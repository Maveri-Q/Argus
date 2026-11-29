// Judge Mode routes (DEMO ONLY, testnet). See packages/argus-core/src/demo.ts and docs/THREAT_MODEL.md.
//
// POST /demo/start     {address, classicalPublicKey}  -> funds the judge and their new demo treasury (one tx)
// POST /demo/treasury  {address}                      -> registers the treasury's member set (bots + judge)
// POST /demo/cosign/:id                               -> a bot reviews the proposal like a phone, and signs only if it passes
// POST /demo/tamper    {address, change, to?, uqor?}  -> the judge plays the hacker: a bot's signed proposal, changed as the
//                                                       judge picks, stored as a hacked relay would serve it; the other bot reviews it
//
// The bot and funder keys exist only in this Worker's secrets and only ever sign for demo treasuries.
import type { Hono } from "hono";
import { fromBase64, toBase64 } from "@cosmjs/encoding";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import {
  ChainSocket, RelayClient, reviewProposal, approveRound1, approveRound2, fetchBalances, fetchPqKey, fetchBaseAccount,
  demoTreasuryKey, fundDemo, registerDemoMemberSet, demoTreasuryReady, botVerdict, demoTamper, DEMO_TAMPERS, proposalId, type DemoTamper,
  DEMO_LIMITS, DENOM, type MemberKeys,
} from "@argus/core";
import type { Store } from "./app.ts";
import { CHAIN_ID } from "./chain.ts";

export interface DemoKeys {
  funder: MemberKeys;
  bots: [MemberKeys, MemberKeys];
}

interface JudgeRecord {
  judge: string;
  classicalPublicKey: string; // base64
  treasury: string;
  fundTx: string;
  memberSetTx?: string;
  createdAt: string;
}

export function addDemoRoutes(app: Hono, o: {
  store: Store;
  keys: () => Promise<DemoKeys | null>;
  /** In-process relay calls, so bots use exactly the client a phone uses. */
  self: (url: string, init: RequestInit) => Promise<Response>;
  rpc: string;
  locked: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  now?: () => Date;
}) {
  const now = o.now ?? (() => new Date());
  const bad = (c: any, msg: string, status = 400) => c.json({ error: msg }, status);
  const getJ = async (addr: string): Promise<JudgeRecord | null> => {
    const s = await o.store.get(`demo:j:${addr}`);
    return s ? JSON.parse(s) : null;
  };
  const keysOr = async (c: any) => {
    const k = await o.keys();
    if (!k) throw Object.assign(new Error("Judge Mode is not set up on this relay."), { status: 503 });
    return k;
  };
  const relayFor = () => new RelayClient("http://relay.internal", o.self);
  const body = async (c: any) => {
    const t = await c.req.text();
    if (t.length > 4096) throw new Error("request too large");
    return JSON.parse(t || "{}");
  };
  const run = (fn: (c: any) => Promise<Response>) => async (c: any) => {
    try {
      return await fn(c);
    } catch (e: any) {
      return bad(c, e.message ?? String(e), e.status ?? 500);
    }
  };

  app.get("/demo/status", run(async (c) => {
    const k = await o.keys();
    if (!k) return c.json({ enabled: false });
    const chain = new ChainSocket(o.rpc);
    const bal = (await fetchBalances(chain, k.funder.address)).find((b) => b.denom === DENOM)?.amount ?? "0";
    const day = now().toISOString().slice(0, 10);
    const used = Number((await o.store.get(`demo:day:${day}`)) ?? "0");
    return c.json({
      enabled: BigInt(bal) >= DEMO_LIMITS.funderFloorUqor && used < DEMO_LIMITS.perDay,
      funder: k.funder.address, bots: k.bots.map((b) => b.address), funderUqor: bal, usedToday: used, perDay: DEMO_LIMITS.perDay,
    });
  }));

  // 1. Fund the judge and the demo treasury. Rate-limited per visitor and per day; one treasury per judge key.
  app.post("/demo/start", run(async (c) => {
    const k = await keysOr(c);
    const j = await body(c);
    const address = String(j.address ?? "");
    let pub: Uint8Array;
    try {
      pub = fromBase64(String(j.classicalPublicKey ?? ""));
    } catch {
      return bad(c, "bad public key");
    }
    if (pub.length !== 33 || pubkeyToAddress(encodeSecp256k1Pubkey(pub), "qor") !== address) return bad(c, "the public key does not match the address");
    if (k.bots.some((b) => b.address === address) || address === k.funder.address) return bad(c, "not a judge address");
    return o.locked("demo:funder", async () => {
      const old = await getJ(address);
      if (old) return c.json(old);
      const day = now().toISOString().slice(0, 10);
      const ip = c.req.header("cf-connecting-ip") ?? "local";
      const ipKey = `demo:ip:${day}:${ip}`, dayKey = `demo:day:${day}`;
      const ipUsed = Number((await o.store.get(ipKey)) ?? "0"), dayUsed = Number((await o.store.get(dayKey)) ?? "0");
      if (ipUsed >= DEMO_LIMITS.perIpPerDay) return bad(c, `You already made ${ipUsed} demo treasuries today. That is the limit. Try again tomorrow.`, 429);
      if (dayUsed >= DEMO_LIMITS.perDay) return bad(c, `Judge Mode made ${dayUsed} demo treasuries today. That is the daily limit. Try again tomorrow, or follow JUDGES.md to run it yourself.`, 429);
      const chain = new ChainSocket(o.rpc);
      const bal = BigInt((await fetchBalances(chain, k.funder.address)).find((b) => b.denom === DENOM)?.amount ?? "0");
      if (bal < DEMO_LIMITS.funderFloorUqor) return bad(c, "The demo funder is out of test QOR. The team has been told. Try again later.", 503);
      const t = demoTreasuryKey(k.bots, pub);
      // Count the attempt BEFORE paying: if the payment times out after it was sent, it still counts, so a retry
      // cannot make the funder pay again past the limits.
      await o.store.put(ipKey, String(ipUsed + 1));
      await o.store.put(dayKey, String(dayUsed + 1));
      const fundTx = await fundDemo(chain, CHAIN_ID, k.funder, address, t.address);
      const rec: JudgeRecord = { judge: address, classicalPublicKey: toBase64(pub), treasury: t.address, fundTx, createdAt: now().toISOString() };
      await o.store.put(`demo:j:${address}`, JSON.stringify(rec));
      return c.json(rec);
    });
  }));

  // 2. Register the member set once the judge's ML-DSA-87 key is on chain.
  app.post("/demo/treasury", run(async (c) => {
    const k = await keysOr(c);
    const address = String((await body(c)).address ?? "");
    const rec = await getJ(address);
    if (!rec) return bad(c, "Start Judge Mode first.", 404);
    return o.locked(`demo:t:${rec.treasury}`, async () => {
      const chain = new ChainSocket(o.rpc);
      if (await demoTreasuryReady(chain, rec.treasury)) {
        await o.store.put(`demo:t:${rec.treasury}`, address);
        return c.json(rec);
      }
      const judgePq = await fetchPqKey(chain, address);
      if (!judgePq) return bad(c, "Your post-quantum key is not on chain yet. Register it first.", 409);
      const t = demoTreasuryKey(k.bots, fromBase64(rec.classicalPublicKey));
      const pqOf = (a: string) => (a === address ? judgePq : k.bots.find((b) => b.address === a)!.pqPublicKey);
      rec.memberSetTx = await registerDemoMemberSet(chain, CHAIN_ID, t, k.bots, pqOf);
      await o.store.put(`demo:j:${address}`, JSON.stringify(rec));
      await o.store.put(`demo:t:${rec.treasury}`, address);
      return c.json(rec);
    });
  }));

  // 3. A bot co-signs. It reviews exactly as a phone does, then applies stricter rules. Then it sends it if ready.
  app.post("/demo/cosign/:id", run(async (c) => {
    const k = await keysOr(c);
    const id = c.req.param("id");
    if (!/^[0-9a-f]{64}$/.test(id)) return bad(c, "bad id");
    const relay = relayFor();
    const rec0 = await relay.get(id).catch(() => null);
    if (!rec0) return bad(c, "no such proposal", 404);
    const judge = await o.store.get(`demo:t:${rec0.treasury}`);
    if (!judge) return bad(c, "Bots only sign for demo treasuries.", 403);
    if (rec0.sealed) return bad(c, "Bots cannot open sealed proposals. Turn sealing off in Judge Mode.", 409);
    const chain = new ChainSocket(o.rpc);
    const signers = rec0.proposal!.classicalSigners;
    const t = demoTreasuryKey(k.bots, fromBase64((await getJ(judge))!.classicalPublicKey));
    const humanSlot = t.memberOrder.indexOf(judge);
    const bot = k.bots.find((b) => signers.includes(t.memberOrder.indexOf(b.address))) ?? k.bots[0];
    const botSlot = t.memberOrder.indexOf(bot.address);
    const review = await reviewProposal({ id, relay, chain, chainId: CHAIN_ID, me: bot });
    const v = botVerdict(review, humanSlot);
    if (!v.sign) return c.json({ bot: botSlot, signed: false, reasons: v.reasons });
    if (!review.alreadySignedRound1) await approveRound1(review, bot, relay);
    let sent: any = null;
    if (signers.includes(botSlot)) {
      const r2 = await approveRound2(review, bot, relay);
      if (r2.done) {
        const now = await relay.get(id);
        if (now.txBytes && !now.broadcast) sent = await relay.broadcast(id);
      }
    }
    return c.json({ bot: botSlot, signed: true, reasons: v.reasons, broadcast: sent });
  }));

  // 4. "Tamper with this": the judge is the hacker. A bot proposes and signs an honest payment; the relay changes it
  // the way the judge picked and serves the changed one, like a hacked relay would. The judge's own phone then
  // fetches it fresh and checks it. Never broadcast: no bot signs it, and it is not the human's proposal.
  app.post("/demo/tamper", run(async (c) => {
    const k = await keysOr(c);
    const j = await body(c);
    const address = String(j.address ?? "");
    const change = String(j.change ?? "") as DemoTamper;
    if (!DEMO_TAMPERS.some((t) => t.id === change)) return bad(c, "pick what to change");
    let to: string | undefined, uqor: bigint | undefined;
    if (j.to) {
      to = String(j.to).trim();
      if (!/^qor1[0-9a-z]{38}$/.test(to)) return bad(c, "That is not a QoreChain address (qor1…).");
    }
    if (j.uqor !== undefined) {
      try { uqor = BigInt(j.uqor); } catch { return bad(c, "bad amount"); }
      if (uqor <= 0n || uqor > 1_000_000_000_000n) return bad(c, "Pick an amount between 0 and 1,000,000 QOR.");
    }
    const rec = await getJ(address);
    if (!rec || !(await o.store.get(`demo:t:${rec.treasury}`))) return bad(c, "Make your demo treasury first.", 404);
    const tcKey = `demo:tc:${now().toISOString().slice(0, 10)}:${address}`;
    const tc = Number((await o.store.get(tcKey)) ?? "0");
    if (tc >= DEMO_LIMITS.tampersPerDay) return bad(c, `You tried ${tc} tampers today. That is the limit. Try again tomorrow.`, 429);
    await o.store.put(tcKey, String(tc + 1));
    const chain = new ChainSocket(o.rpc);
    const acc = await fetchBaseAccount(chain, rec.treasury);
    if (!acc) return bad(c, "The demo treasury is not on chain yet.", 409);
    const t = demoTreasuryKey(k.bots, fromBase64(rec.classicalPublicKey));
    const humanSlot = t.memberOrder.indexOf(address);
    const [botA, botB] = k.bots;
    const a = demoTamper({ chainId: CHAIN_ID, treasury: rec.treasury, t, accountNumber: acc.accountNumber, sequence: acc.sequence, proposer: botA, honestTo: k.funder.address, humanSlot, change, to, uqor });
    const id = proposalId(a.served);
    // One tamper record per judge: the previous one is cleared, so looping this cannot fill the relay's storage.
    const lastKey = `demo:tamper:${address}`;
    const last = await o.store.get(lastKey);
    if (last && last !== id) await o.store.put(`p:${last}`, "");
    await o.store.put(lastKey, id);
    await o.store.put(`p:${id}`, JSON.stringify({
      id, proposal: a.served, treasury: rec.treasury, sequence: a.served.sequence, createdAt: now().toISOString(),
      pq: { [String(a.proposerSlot)]: toBase64(a.proposerSig) }, classical: {}, demoTamper: change,
    }));
    const review = await reviewProposal({ id, relay: relayFor(), chain, chainId: CHAIN_ID, me: botB });
    return c.json({
      id, change, botA: a.proposerSlot, botB: t.memberOrder.indexOf(botB.address),
      // what the other bot's phone checks say (the same checks as the judge's phone)
      botBChecksPassed: review.ok, botBRefusals: review.refusals,
      // and whether it would sign: never, because a bot did not get this from the human member
      botBSigned: false, botBReasons: botVerdict(review, humanSlot).reasons,
    });
  }));
}
