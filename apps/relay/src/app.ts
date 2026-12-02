// Argus relay: holds proposals and signatures until enough members have signed.
//
// Everything it stores is public: unsigned tx bytes and signatures. It never sees a private key.
// It still checks every signature against the keys registered on chain, so junk is refused early.
// It cannot forge an approval: the chain checks the signatures again, and each phone checks the
// final body (round 2) before it signs.
// It does NOT pass chain requests through for the apps: phones and the dashboard talk to the chain
// themselves over the CometBFT RPC WebSocket (see packages/argus-core/src/chain.ts), so a hacked relay
// cannot fake the chain's answers.
import { Hono } from "hono";
import { cors } from "hono/cors";
import { fromBase64, toBase64, toHex, fromHex, fromBech32 } from "@cosmjs/encoding";
import { Secp256k1, Secp256k1Signature, sha256 } from "@cosmjs/crypto";
import { SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import {
  proposalId,
  checkProposal,
  verifyRound1,
  finalBodyBytes,
  round2SignDoc,
  assembleProposal,
  ML_DSA_87_SIGNATURE_SIZE,
  verifyUpload,
  verifyAlarm,
  ALARM_LIMITS,
  isSetup,
  setupId,
  checkSetupProposal,
  verifySetupSignature,
  assembleSetup,
  planTreasury,
  verifyRoomJoin,
  ROOM_ID,
  SETUP_MAX_MEMBERS,
  type Room,
  type Proposal,
  type SealedProposal,
  type Alarm,
} from "@argus/core";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import type { Chain } from "./chain.ts";
import { addDemoRoutes, type DemoKeys } from "./demo.ts";
import { CHAIN_ID } from "./chain.ts";

export interface Store {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

export interface Record {
  id: string;
  proposal?: Proposal; // plain proposals
  sealed?: SealedProposal; // sealed proposals: the relay cannot read these, phones check everything
  pqSlots?: number[]; // sealed only: the post-quantum signatures every phone must use, frozen at the threshold
  treasury: string;
  sequence: string;
  createdAt: string;
  pq: { [slot: string]: string }; // base64 ML-DSA-87 signatures
  finalBody?: string; // base64, frozen once enough PQ signatures exist
  classical: { [slot: string]: string }; // base64 64-byte secp256k1 signatures
  txBytes?: string; // base64, ready to broadcast
  broadcast?: { hash: string; code: number; rawLog?: string };
  alarms?: { [slot: string]: Alarm }; // Team Tamper Alarm: a member's phone refused this as changed (signed by that member)
}

const MAX_BODY = 64 * 1024;
const ML_DSA_87_SIG = 4627;
const HEX64 = /^[0-9a-f]{64}$/;

export function createApp(opts: { store: Store; chain: Chain; origins?: string[]; demo?: { keys: () => Promise<DemoKeys | null>; rpc: string } }) {
  const { store, chain } = opts;
  const app = new Hono();
  app.use("*", cors({ origin: opts.origins ?? "*", allowMethods: ["GET", "POST", "PUT"], allowHeaders: ["content-type"] }));

  const load = async (id: string): Promise<Record | null> => {
    const s = await store.get(`p:${id}`);
    return s ? (JSON.parse(s) as Record) : null;
  };
  const save = (r: Record) => store.put(`p:${r.id}`, JSON.stringify(r));
  // One change at a time per key: two phones posting at once must not overwrite each other's signature.
  const locks = new Map<string, Promise<unknown>>();
  const locked = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const run = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    locks.set(key, tail);
    tail.then(() => { if (locks.get(key) === tail) locks.delete(key); });
    return run;
  };
  const bad = (c: any, msg: string, status = 400) => c.json({ error: msg }, status);
  const readJson = async (c: any) => {
    const t = await c.req.text();
    if (t.length > MAX_BODY) throw new Error("request too large");
    return JSON.parse(t);
  };

  // A treasury's list keeps at most LIST_MAX proposals. Anyone may post an unsigned proposal, so when the list is
  // full the oldest ones with no signature go first. A proposal a member has signed is never pushed out: only a
  // member can add a signature (each is checked against their key on chain), so junk cannot crowd it out.
  const LIST_MAX = 200;
  const addToList = async (treasury: string, id: string) => {
    const listKey = `t:${treasury}`;
    const list: string[] = JSON.parse((await store.get(listKey)) ?? "[]");
    if (list.includes(id)) return;
    let next = [id, ...list];
    if (next.length > LIST_MAX) {
      const recs = await Promise.all(next.map(load));
      const signed = new Set(next.filter((x, i) => recs[i] && Object.keys(recs[i]!.pq).length > 0));
      for (let i = next.length - 1; i > 0 && next.length > LIST_MAX; i--) if (!signed.has(next[i])) next.splice(i, 1);
    }
    await store.put(listKey, JSON.stringify(next));
  };

  app.get("/health", (c) => c.json({ ok: true, chainId: CHAIN_ID }));

  // ---- proposals
  app.post("/proposals", async (c) => {
    let p: Proposal;
    try {
      p = (await readJson(c)).proposal;
      if (isSetup(p)) throw new Error("a setup goes to /setups");
      fromBech32(p.treasury, 90);
    } catch (e: any) {
      return bad(c, "bad proposal: " + e.message);
    }
    const t = await chain.treasury(p.treasury).catch((e) => e as Error);
    if (t instanceof Error) return bad(c, t.message);
    const problems = checkProposal(p, t.pubkey, { chainId: CHAIN_ID, accountNumber: t.accountNumber, sequence: t.sequence });
    if (problems.length) return bad(c, problems.join("; "));
    const id = proposalId(p);
    await locked(`t:${p.treasury}`, async () => {
      if (await load(id)) return;
      await save({ id, proposal: p, treasury: p.treasury, sequence: p.sequence, createdAt: new Date().toISOString(), pq: {}, classical: {} });
      await addToList(p.treasury, id);
    });
    return c.json({ id });
  });

  // ---- setups: a new treasury registers its member set. Classical signatures only (see packages/argus-core/src/setup.ts).
  app.post("/setups", async (c) => {
    let p: Proposal;
    try {
      p = (await readJson(c)).proposal;
      if (!isSetup(p) || !Array.isArray(p.setup.members) || p.setup.members.length > 10) throw new Error("not a setup");
      fromBech32(p.treasury, 90);
    } catch (e: any) {
      return bad(c, "bad setup: " + e.message);
    }
    const acc = await chain.newTreasury(p.treasury);
    if (!acc) return bad(c, "This treasury has no QOR yet, so it is not on chain. Send it some QOR first.");
    const members = await Promise.all(p.setup.members.map((a) => chain.member(a)));
    const problems = checkSetupProposal(p, { chainId: CHAIN_ID, ...acc, members });
    if (problems.length) return bad(c, problems.join("; "));
    const id = setupId(p);
    await locked(`t:${p.treasury}`, async () => {
      if (await load(id)) return;
      await save({ id, proposal: p, treasury: p.treasury, sequence: p.sequence, createdAt: new Date().toISOString(), pq: {}, classical: {} });
      await addToList(p.treasury, id);
    });
    return c.json({ id });
  });

  // A setup member's signature: checked against their classical key on chain, then the tx is built once all are in.
  const postSetupSig = async (c: any, r: Record) => {
    const p = r.proposal!;
    if (!isSetup(p)) throw new Error("not a setup");
    let slot: number, sig: Uint8Array;
    try {
      const j = await readJson(c);
      slot = Number(j.slot);
      sig = fromBase64(j.signature);
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    if (!p.classicalSigners.includes(slot)) return bad(c, "this member is not one of the agreed signers");
    if (sig.length !== 64) return bad(c, "not a 64-byte secp256k1 signature");
    const m = await chain.member(p.setup.members[slot]);
    if (!m.classical || !(await verifySetupSignature(p, m.classical, sig))) return bad(c, "signature does not verify for this member");
    r.classical[String(slot)] = toBase64(sig);
    if (p.classicalSigners.every((s) => r.classical[String(s)])) {
      const sigs = new Map(p.classicalSigners.map((s) => [s, fromBase64(r.classical[String(s)])] as const));
      r.txBytes = toBase64(assembleSetup(p, sigs));
    }
    await save(r);
    return c.json({ ok: true, classical: Object.keys(r.classical).length, ready: Boolean(r.txBytes) });
  };

  // ---- invite rooms (see packages/argus-core/src/setup.ts). The organiser's key is a random secret only they hold;
  // the relay keeps its hash. A member joins by signing with their post-quantum key, checked against the chain.
  const loadRoom = async (id: string) => {
    const s = await store.get(`r:${id}`);
    return s ? (JSON.parse(s) as Room & { keyHash: string }) : null;
  };
  const publicRoom = ({ keyHash: _k, ...r }: Room & { keyHash: string }): Room => r;
  app.post("/rooms", async (c) => {
    const rand = (n: number) => toHex(crypto.getRandomValues(new Uint8Array(n)));
    const id = rand(16), key = rand(32);
    await store.put(`r:${id}`, JSON.stringify({ id, createdAt: new Date().toISOString(), members: [], plan: null, keyHash: toHex(sha256(fromHex(key))) }));
    return c.json({ id, key });
  });
  app.get("/rooms/:id", async (c) => {
    const r = ROOM_ID.test(c.req.param("id")) ? await loadRoom(c.req.param("id")) : null;
    return r ? c.json(publicRoom(r)) : bad(c, "no such invite", 404);
  });
  app.post("/rooms/:id/join", (c) => locked(`r:${c.req.param("id")}`, async () => {
    const r = ROOM_ID.test(c.req.param("id")) ? await loadRoom(c.req.param("id")) : null;
    if (!r) return bad(c, "no such invite", 404);
    let address: string, sig: Uint8Array;
    try {
      const j = await readJson(c);
      address = String(j.address);
      sig = fromBase64(j.signature);
      fromBech32(address, 90);
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    if (r.members.includes(address)) return c.json(publicRoom(r));
    if (r.plan) return bad(c, "The organiser has closed the member list. Ask them for a new invite.", 409);
    if (r.members.length >= SETUP_MAX_MEMBERS) return bad(c, `This invite is full (${SETUP_MAX_MEMBERS} members).`, 409);
    const m = await chain.member(address);
    if (m.problem || !m.pq) return bad(c, `${address} ${m.problem}`);
    if (sig.length !== ML_DSA_87_SIGNATURE_SIZE || !verifyRoomJoin(CHAIN_ID, r.id, address, m.pq, sig))
      return bad(c, "this request is not signed by that member's post-quantum key", 403);
    r.members.push(address);
    await store.put(`r:${r.id}`, JSON.stringify(r));
    return c.json(publicRoom(r));
  }));
  app.post("/rooms/:id/close", (c) => locked(`r:${c.req.param("id")}`, async () => {
    const r = ROOM_ID.test(c.req.param("id")) ? await loadRoom(c.req.param("id")) : null;
    if (!r) return bad(c, "no such invite", 404);
    let key: string, threshold: number;
    try {
      const j = await readJson(c);
      key = String(j.key);
      threshold = Number(j.threshold);
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    let ok = false;
    try { ok = toHex(sha256(fromHex(key))) === r.keyHash; } catch { ok = false; }
    if (!ok) return bad(c, "only the organiser can close this invite", 403);
    if (r.plan) return c.json(publicRoom(r));
    const plan = planTreasury(await Promise.all(r.members.map((a) => chain.member(a))), threshold);
    if (!plan.key) return bad(c, plan.problems.join(" "));
    r.plan = { members: plan.key.memberOrder, threshold, treasury: plan.key.address };
    await store.put(`r:${r.id}`, JSON.stringify(r));
    return c.json(publicRoom(r));
  }));

  app.get("/proposals/:id", async (c) => {
    const r = await load(c.req.param("id"));
    return r ? c.json(r) : bad(c, "no such proposal", 404);
  });

  app.get("/treasuries/:addr/proposals", async (c) => {
    const ids: string[] = JSON.parse((await store.get(`t:${c.req.param("addr")}`)) ?? "[]");
    const recs = (await Promise.all(ids.map(load))).filter(Boolean) as Record[];
    return c.json(recs.map((r) => ({ id: r.id, sealed: Boolean(r.sealed), title: r.proposal?.title ?? null, sequence: r.sequence ?? r.proposal?.sequence, createdAt: r.createdAt, pq: Object.keys(r.pq).length, classical: Object.keys(r.classical).length, broadcast: r.broadcast ?? null, alarms: Object.keys(r.alarms ?? {}).length })));
  });

  // ---- recipient cards (QoreSeal). Public. Checked here against the chain to refuse junk; phones check again.
  app.put("/cards/:addr", async (c) => {
    const addr = c.req.param("addr");
    let card: any;
    try {
      card = (await readJson(c)).card;
      fromBech32(addr, 90);
    } catch (e: any) {
      return bad(c, "bad card: " + e.message);
    }
    const why = await chain.checkCard(addr, card).catch((e) => e.message as string);
    if (why) return bad(c, "card refused: " + why);
    await store.put(`c:${addr}`, JSON.stringify(card));
    return c.json({ ok: true });
  });
  app.get("/cards/:addr", async (c) => {
    const s = await store.get(`c:${c.req.param("addr")}`);
    return s ? c.json({ card: JSON.parse(s) }) : bad(c, "no card", 404);
  });

  // ---- sealed proposals: ciphertext only. The relay checks the outside (treasury, sequence, sizes).
  app.post("/sealed", async (c) => {
    let s: SealedProposal;
    try {
      s = (await readJson(c)).sealed;
      fromBech32(s.treasury, 90);
      if (s.v !== 1 || !HEX64.test(s.id) || !/^\d+$/.test(s.sequence) || typeof s.envelope !== "string") throw new Error("malformed");
    } catch (e: any) {
      return bad(c, "bad sealed proposal: " + e.message);
    }
    const t = await chain.treasury(s.treasury).catch((e) => e as Error);
    if (t instanceof Error) return bad(c, t.message);
    if (BigInt(s.sequence) !== t.sequence) return bad(c, `stale: the treasury is at transaction #${t.sequence}`);
    await locked(`t:${s.treasury}`, async () => {
      if (await load(s.id)) return;
      await save({ id: s.id, sealed: s, treasury: s.treasury, sequence: s.sequence, createdAt: new Date().toISOString(), pq: {}, classical: {} });
      await addToList(s.treasury, s.id);
    });
    return c.json({ id: s.id });
  });

  // For sealed proposals the relay cannot verify signatures (it cannot see what was signed). It keeps one
  // signature per member slot; a newer one replaces an older one. Phones verify each before using it.
  const postSealedSig = async (c: any, r: Record, kind: "pq" | "classical") => {
    let slot: number, sig: Uint8Array, auth: Uint8Array;
    try {
      const j = await readJson(c);
      slot = Number(j.slot);
      sig = fromBase64(j.signature);
      auth = fromBase64(j.auth ?? "");
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    const t = await chain.treasury(r.treasury);
    if (!Number.isInteger(slot) || slot < 0 || slot >= t.memberPqKeys.length) return bad(c, "no such member");
    if (kind === "pq" && sig.length !== ML_DSA_87_SIG) return bad(c, "not an ML-DSA-87 signature");
    if (kind === "classical" && sig.length !== 64) return bad(c, "not a 64-byte secp256k1 signature");
    // Signed upload: only the member in this slot can add a signature here, checked against their key on chain.
    if (auth.length !== ML_DSA_87_SIG || !verifyUpload(r.sealed!, kind, slot, sig, auth, t.memberPqKeys[slot]))
      return bad(c, "this upload is not signed by that member's post-quantum key", 403);
    if (kind === "pq") {
      if (r.pqSlots) return bad(c, "the post-quantum round is closed; its signatures are fixed", 409);
      r.pq[String(slot)] = toBase64(sig);
      if (Object.keys(r.pq).length >= t.threshold) r.pqSlots = Object.keys(r.pq).map(Number).sort((a, b) => a - b);
    } else {
      if (!r.pqSlots) return bad(c, "round 1 is not finished", 409);
      r.classical[String(slot)] = toBase64(sig);
    }
    await save(r);
    return c.json({ ok: true, [kind]: Object.keys(r[kind]).length, pqSlots: r.pqSlots ?? null });
  };

  // A phone broadcasts a sealed proposal itself and reports the hash. The relay records it only if the chain has it.
  app.post("/proposals/:id/broadcasted", (c) => locked(c.req.param("id"), async () => {
    const r = await load(c.req.param("id"));
    if (!r) return bad(c, "no such proposal", 404);
    let hash: string;
    try {
      hash = String((await readJson(c)).hash).toUpperCase();
      if (!/^[0-9A-F]{64}$/.test(hash)) throw new Error("hash must be 64 hex characters");
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    // Never replace a recorded result, and accept only the transaction this proposal became: for a plain proposal
    // the relay has the bytes, so the hash must be theirs; a sealed one must at least use the proposal's sequence.
    // (The same hash may come again: the block result replaces the first, CheckTx-only answer.)
    if (r.broadcast && r.broadcast.hash !== hash) return bad(c, "this proposal already has a recorded broadcast", 409);
    if (!r.sealed && (!r.txBytes || hash !== toHex(sha256(fromBase64(r.txBytes))).toUpperCase()))
      return bad(c, "that hash is not this proposal's transaction");
    const tx = await chain.txResult(hash);
    if (!tx) return bad(c, "the chain does not have this transaction (yet)", 404);
    if (tx.sender !== r.treasury) return bad(c, "that transaction is not from this treasury");
    if (r.sealed && tx.sequence !== String(r.sequence)) return bad(c, "that transaction uses another sequence than this proposal");
    r.broadcast = { hash, code: tx.code, rawLog: tx.rawLog };
    await save(r);
    return c.json(r.broadcast);
  }));

  // ---- round 1: post-quantum signatures
  app.post("/proposals/:id/pq", (c) => locked(c.req.param("id"), async () => {
    const r = await load(c.req.param("id"));
    if (!r) return bad(c, "no such proposal", 404);
    if (r.sealed) return postSealedSig(c, r, "pq");
    if (isSetup(r.proposal)) return bad(c, "a setup has no post-quantum round: the treasury has no post-quantum keys yet", 409);
    const proposal = r.proposal!;
    if (r.finalBody) return bad(c, "enough post-quantum signatures already; the final body is fixed", 409);
    let slot: number, sig: Uint8Array;
    try {
      const j = await readJson(c);
      slot = Number(j.slot);
      sig = fromBase64(j.signature);
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    const t = await chain.treasury(proposal.treasury);
    if (!Number.isInteger(slot) || slot < 0 || slot >= t.memberPqKeys.length) return bad(c, "no such member");
    if (sig.length !== ML_DSA_87_SIGNATURE_SIZE) return bad(c, "not an ML-DSA-87 signature");
    if (!verifyRound1(proposal, t.memberPqKeys[slot], sig)) return bad(c, "signature does not verify for this member");
    r.pq[String(slot)] = toBase64(sig);
    if (Object.keys(r.pq).length >= t.threshold) {
      const sigs = new Map(Object.entries(r.pq).map(([s, b]) => [Number(s), fromBase64(b)] as const));
      r.finalBody = toBase64(finalBodyBytes(proposal, t.memberPqKeys.length, sigs));
    }
    await save(r);
    return c.json({ ok: true, pq: Object.keys(r.pq).length, threshold: t.threshold, finalBody: r.finalBody ?? null });
  }));

  // ---- Team Tamper Alarm. A member's phone refused this proposal because it was changed, and says so, signed
  // with its ML-DSA-87 key. Checked here against that member's key on chain, so nobody else can raise one.
  // Phones and the dashboard check the signature again themselves. One alarm per member per proposal.
  app.post("/proposals/:id/alarms", (c) => locked(c.req.param("id"), async () => {
    const r = await load(c.req.param("id"));
    if (!r) return bad(c, "no such proposal", 404);
    let a: Alarm;
    try {
      a = (await readJson(c)).alarm;
      if (!a || typeof a !== "object") throw new Error("no alarm");
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    if (a.proposalId !== r.id) return bad(c, "this alarm is for another proposal");
    if (a.treasury !== r.treasury) return bad(c, "this alarm is for another treasury");
    if (a.chainId !== CHAIN_ID) return bad(c, "this alarm is for another chain");
    if (!Array.isArray(a.reasons) || a.reasons.length === 0 || a.reasons.length > ALARM_LIMITS.reasons) return bad(c, "an alarm needs 1 to 8 reasons");
    const at = Date.parse(String(a.createdAt));
    if (!Number.isFinite(at) || Math.abs(Date.now() - at) > 15 * 60_000) return bad(c, "the alarm's time is not now");
    let t;
    try { t = await chain.treasury(r.treasury); } catch (e: any) { return bad(c, e.message, 409); }
    const slot = Number(a.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= t.memberPqKeys.length) return bad(c, "no such member");
    let reporter = "";
    try { reporter = pubkeyToAddress(encodeSecp256k1Pubkey(t.memberClassicalKeys[slot]), "qor"); } catch { reporter = ""; }
    if (reporter && reporter !== a.reporter) return bad(c, "that member is not at this slot", 403);
    if (!verifyAlarm(a, t.memberPqKeys[slot])) return bad(c, "the alarm is not signed by this member's post-quantum key", 403);
    r.alarms = { ...(r.alarms ?? {}), [String(slot)]: a };
    await save(r);
    return c.json({ ok: true, alarms: Object.keys(r.alarms).length });
  }));

  // ---- round 2: classical signatures over the final body
  app.post("/proposals/:id/classical", (c) => locked(c.req.param("id"), async () => {
    const r = await load(c.req.param("id"));
    if (!r) return bad(c, "no such proposal", 404);
    if (r.sealed) return postSealedSig(c, r, "classical");
    if (isSetup(r.proposal)) return postSetupSig(c, r);
    const proposal = r.proposal!;
    if (!r.finalBody) return bad(c, "round 1 is not finished", 409);
    let slot: number, sig: Uint8Array;
    try {
      const j = await readJson(c);
      slot = Number(j.slot);
      sig = fromBase64(j.signature);
    } catch (e: any) {
      return bad(c, "bad request: " + e.message);
    }
    if (!proposal.classicalSigners.includes(slot)) return bad(c, "this member is not in the agreed round-2 set");
    const t = await chain.treasury(proposal.treasury);
    const doc = SignDoc.encode(round2SignDoc(proposal, fromBase64(r.finalBody))).finish();
    let ok = false;
    try {
      ok = await Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(sig), sha256(doc), t.memberClassicalKeys[slot]);
    } catch {
      ok = false;
    }
    if (!ok) return bad(c, "signature does not verify for this member");
    r.classical[String(slot)] = toBase64(sig);
    if (proposal.classicalSigners.every((s) => r.classical[String(s)])) {
      const m = new Map(Object.entries(r.classical).map(([s, b]) => [Number(s), fromBase64(b)] as const));
      r.txBytes = toBase64(assembleProposal(proposal, fromBase64(r.finalBody), m));
    }
    await save(r);
    return c.json({ ok: true, classical: Object.keys(r.classical).length, ready: Boolean(r.txBytes) });
  }));

  // ---- broadcast (anyone may press it; the bytes are fully signed)
  app.post("/proposals/:id/broadcast", (c) => locked(c.req.param("id"), async () => {
    const r = await load(c.req.param("id"));
    if (!r) return bad(c, "no such proposal", 404);
    if (r.sealed) return bad(c, "sealed proposals are broadcast by a member's phone", 409);
    if (!r.txBytes) return bad(c, "not fully signed yet", 409);
    if (r.broadcast?.code === 0) return c.json(r.broadcast);
    const res = await chain.broadcast(r.txBytes);
    const tr = JSON.parse(res.body).tx_response;
    if (!tr) return bad(c, "broadcast failed: " + res.body.slice(0, 300), 502);
    r.broadcast = { hash: tr.txhash, code: tr.code, rawLog: tr.raw_log };
    await save(r);
    return c.json(r.broadcast);
  }));

  // Judge Mode (DEMO ONLY): bots that co-sign for demo treasuries, after the same checks a phone runs.
  if (opts.demo) addDemoRoutes(app, { store, keys: opts.demo.keys, rpc: opts.demo.rpc, locked, self: (url, init) => Promise.resolve(app.fetch(new Request(url, init))) });

  app.onError((e, c) => c.json({ error: e.message }, 500));
  return app;
}
