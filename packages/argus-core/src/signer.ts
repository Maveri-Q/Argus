// What a signer's phone does with a proposal. The Eye app draws the screens; this file decides.
//
// Never sign if: the bytes don't hash to the id from the QR, the proposal doesn't fit the treasury on chain,
// this member's key isn't the one registered, the chain reads the bytes differently, or a CRITICAL risk wasn't
// confirmed by typing the phrase. Every check reads the chain directly (ChainSocket), not through the relay.
import { fromBase64, toBase64, toHex } from "@cosmjs/encoding";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { ChainSocket, fetchAccount, fetchMemberSet, broadcastTx, txByHash, type ChainMemberSet } from "./chain.ts";
import { checkProposal, proposalId, proposalFingerprint, signRound1, verifyRound1, checkFinalBody, finalBodyBytes, round2SignDoc, assembleProposal, type Proposal } from "./proposal.ts";
import { openSealedProposal, signUpload, fetchKemKey, sealRecipients, sealProposal, type SealedProposal } from "./seal.ts";
import { checkIntent, type SignedIntent } from "./intent.ts";
import { sharedMemberKeys } from "./multisig.ts";
import type { SealKeyPair } from "@qorechain/qoreseal";
import { summaryFromBytes, describeIntent, type TxSummary, formatCoin } from "./decode.ts";
import { assessRisk, hasCritical, type Flag } from "./risk.ts";
import { checkWithChain, type Screen } from "./textual.ts";
import type { Fingerprint } from "./fingerprint.ts";
import { signAlarm, verifyAlarm, tamperReasons, type Alarm } from "./alarm.ts";

export const CRITICAL_PHRASE = "I understand the risk";

export interface MemberKeys {
  address: string;
  classicalPublicKey: Uint8Array;
  classicalPrivateKey: Uint8Array;
  pqPublicKey: Uint8Array;
  pqSecretKey: Uint8Array;
  sealKeys?: SealKeyPair; // ML-KEM-1024 + X25519, to open sealed proposals
}

export interface RelayRecord {
  id: string;
  proposal?: Proposal;
  sealed?: SealedProposal;
  pqSlots?: number[] | null;
  treasury?: string;
  sequence?: string;
  createdAt: string;
  pq: Record<string, string>;
  finalBody?: string;
  classical: Record<string, string>;
  txBytes?: string;
  broadcast?: { hash: string; code: number; rawLog?: string };
  alarms?: Record<string, Alarm>;
}

export class RelayClient {
  /** fetcher: the relay itself passes its own app here, so its demo bots can use this client in-process. */
  constructor(readonly base: string, private fetcher: (url: string, init: RequestInit) => Promise<Response> = (u, i) => fetch(u, i)) {}
  private async req(method: string, path: string, body?: unknown) {
    let r: Response;
    try {
      r = await this.fetcher(this.base.replace(/\/$/, "") + path, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error(`Cannot reach the relay at ${this.base}. Check your connection. An ad blocker or privacy extension may be blocking it: allow this site or try a private window.`);
    }
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok) throw new Error(j.error ?? `relay: HTTP ${r.status}`);
    return j;
  }
  get = (id: string): Promise<RelayRecord> => this.req("GET", `/proposals/${id}`);
  list = (treasury: string): Promise<any[]> => this.req("GET", `/treasuries/${treasury}/proposals`);
  create = (proposal: Proposal): Promise<{ id: string }> => this.req("POST", "/proposals", { proposal });
  createSetup = (proposal: Proposal): Promise<{ id: string }> => this.req("POST", "/setups", { proposal });
  createRoom = (): Promise<{ id: string; key: string }> => this.req("POST", "/rooms");
  room = (id: string): Promise<import("./setup.ts").Room> => this.req("GET", `/rooms/${id}`);
  joinRoom = (id: string, address: string, signature: Uint8Array) => this.req("POST", `/rooms/${id}/join`, { address, signature: toBase64(signature) });
  closeRoom = (id: string, key: string, threshold: number): Promise<import("./setup.ts").Room> => this.req("POST", `/rooms/${id}/close`, { key, threshold });
  postPq = (id: string, slot: number, sig: Uint8Array, auth?: Uint8Array) => this.req("POST", `/proposals/${id}/pq`, { slot, signature: toBase64(sig), ...(auth ? { auth: toBase64(auth) } : {}) });
  postClassical = (id: string, slot: number, sig: Uint8Array, auth?: Uint8Array) => this.req("POST", `/proposals/${id}/classical`, { slot, signature: toBase64(sig), ...(auth ? { auth: toBase64(auth) } : {}) });
  broadcast = (id: string) => this.req("POST", `/proposals/${id}/broadcast`);
  createSealed = (sealed: SealedProposal): Promise<{ id: string }> => this.req("POST", "/sealed", { sealed });
  reportBroadcast = (id: string, hash: string) => this.req("POST", `/proposals/${id}/broadcasted`, { hash });
  postAlarm = (alarm: Alarm) => this.req("POST", `/proposals/${alarm.proposalId}/alarms`, { alarm });
  card = (address: string): Promise<{ card: any }> => this.req("GET", `/cards/${address}`);
  putCard = (address: string, card: unknown) => this.req("PUT", `/cards/${address}`, { card });
}

/**
 * Team Tamper Alarm: if this phone refused the proposal because it was changed, sign an alarm with this member's
 * ML-DSA-87 key and send it to the relay, so the other members see it. Returns the alarm, or null when the
 * refusal is not a sign of tampering or this phone is not a registered member. Never signs the payment itself.
 */
export async function raiseAlarm(r: Review, me: MemberKeys, relay: RelayClient, chainId: string): Promise<Alarm | null> {
  const reasons = tamperReasons(r.refusals);
  if (!reasons.length || r.slot < 0) return null;
  if (toHex(r.memberSet.publicKeys[r.slot] ?? new Uint8Array()) !== toHex(me.pqPublicKey)) return null;
  const alarm = signAlarm({ chainId, treasury: r.proposal.treasury, proposalId: r.record.id, slot: r.slot, reporter: me.address, reasons }, me.pqSecretKey);
  await relay.postAlarm(alarm);
  return alarm;
}

/**
 * Alarms on a proposal that this device checked itself against the member keys on chain. The relay's word is not
 * enough: an alarm that does not verify is dropped. (A hacked relay can still hide alarms, never forge one.)
 */
export function checkedAlarms(record: RelayRecord, memberPqKeys: Uint8Array[], treasury = record.treasury ?? record.proposal?.treasury): Alarm[] {
  return Object.values(record.alarms ?? {}).filter((a) =>
    a && a.proposalId === record.id && a.treasury === treasury && verifyAlarm(a, memberPqKeys[a.slot]));
}

export interface Review {
  ok: boolean; // false = the phone must not sign
  refusals: string[]; // why not, in plain words
  proposal: Proposal;
  record: RelayRecord;
  slot: number; // this member's position in the treasury
  memberSet: ChainMemberSet;
  summary: TxSummary;
  english: string[];
  fee: string;
  flags: Flag[];
  critical: boolean;
  chainLines: Screen[];
  chainAgrees: boolean;
  fingerprint: Fingerprint;
  alreadySignedRound1: boolean;
  inRound2Set: boolean;
  sealed: boolean;
  /** Intent Lock: the sentence the proposer signed (null if none). */
  intent: SignedIntent | null;
  /** This phone's member made the proposal: signing round 1 is confirming the intent. */
  iAmProposer: boolean;
  /** Cross-Check: every post-quantum signature already on the proposal, verified on this phone over these bytes. */
  crossCheck: { slot: number; ok: boolean }[];
  /** The only thing missing is the proposer's own confirmation. Not a reason to distrust the proposal. */
  waitingForProposer: boolean;
  /** Team Tamper Alarm: other members' phones refused this as changed, each checked here against their key on chain. */
  alarms: Alarm[];
}

/** Run every check. Never throws for a bad proposal: it returns ok=false with the reasons. */
export async function reviewProposal(opts: { id: string; relay: RelayClient; chain: ChainSocket; chainId: string; me: MemberKeys }): Promise<Review> {
  const refusals: string[] = [];
  const record = await opts.relay.get(opts.id);
  let p: Proposal;
  if (record.sealed) {
    if (!opts.me.sealKeys) throw new Error("This proposal is sealed and this phone has no encryption key.");
    if (record.sealed.id !== opts.id) throw new Error("The sealed proposal is not the one you scanned.");
    try {
      p = openSealedProposal(record.sealed, opts.chainId, opts.me.sealKeys);
    } catch (e: any) {
      throw new Error(`This sealed proposal does not open with your key: ${e.message}`);
    }
  } else if (record.proposal) {
    p = record.proposal;
  } else throw new Error("The relay sent an empty proposal.");
  if (proposalId(p) !== opts.id) refusals.push("These bytes do not match the code you scanned. Someone changed them.");

  const acc = await fetchAccount(opts.chain, p.treasury);
  const ms = await fetchMemberSet(opts.chain, p.treasury);
  if (!acc.multisig) refusals.push("The treasury has no multisig key on chain yet.");
  if (!ms) refusals.push("The treasury has no post-quantum member set on chain.");
  if (acc.multisig) {
    for (const prob of checkProposal(p, acc.multisig, { chainId: opts.chainId, accountNumber: acc.accountNumber, sequence: acc.sequence })) refusals.push(prob);
  }
  const memberAddrs = acc.memberClassicalKeys.map((k) => pubkeyToAddress(encodeSecp256k1Pubkey(k), "qor"));
  const slot = memberAddrs.indexOf(opts.me.address);
  if (slot < 0) refusals.push("You are not a member of this treasury.");
  else if (ms && toHex(ms.publicKeys[slot] ?? new Uint8Array()) !== toHex(opts.me.pqPublicKey))
    refusals.push("Your post-quantum key is not the one registered for you on chain.");

  const body = fromBase64(p.bodyBytes), auth = fromBase64(p.authInfoBytes);
  const summary = summaryFromBytes(body, auth);
  const flags = assessRisk(summary, p.treasury);

  // Cross-Check: every signature already given must be over exactly the bytes this phone decoded.
  const crossCheck = Object.entries(record.pq).map(([s, b64]) => {
    const key = ms?.publicKeys[Number(s)];
    let ok = false;
    try { ok = Boolean(key) && verifyRound1(p, key!, fromBase64(b64)); } catch { ok = false; }
    return { slot: Number(s), ok };
  }).sort((a, b) => a.slot - b.slot);
  for (const c of crossCheck) if (!c.ok) refusals.push(`Member ${c.slot + 1}'s signature does not match these bytes. Either the proposal was changed after they signed, or the signature is fake.`);
  // One key, one signer: the chain counts a post-quantum key once, so two members who share a key are one signer.
  // Check everyone who has signed, plus this phone.
  if (ms) {
    const signing = [...new Set([...crossCheck.filter((c) => c.ok).map((c) => c.slot), ...(slot >= 0 ? [slot] : [])])].sort((a, b) => a - b);
    for (const [a, b] of sharedMemberKeys(signing.map((s) => ms.publicKeys[s] ?? new Uint8Array()))) {
      refusals.push(`Members ${signing[a] + 1} and ${signing[b] + 1} have the same post-quantum key on chain. The chain counts them as one signer, so their two signatures count once.`);
    }
  }

  // Intent Lock: the memo must hold a member's intent, and it must say what the bytes do.
  const ic = checkIntent(summary.memo, summary.messages, p.treasury, ms?.publicKeys.length ?? 0);
  refusals.push(...ic.problems);
  const proposer = ic.intent && !ic.problems.length ? ic.intent.proposer : -1;
  const iAmProposer = proposer >= 0 && proposer === slot;
  let waitingForProposer = false;
  // Only when the proposer gave no signature at all. A signature that fails Cross-Check is already a refusal of
  // its own, and "has not confirmed yet" would be the wrong reason.
  if (proposer >= 0 && !iAmProposer && !crossCheck.some((c) => c.slot === proposer)) {
    refusals.push(`Member ${proposer + 1} proposed this and has not confirmed it on their phone yet. Their signature on the intent comes first.`);
    waitingForProposer = true;
  }
  const chain = await checkWithChain(opts.chain, opts.chainId, body, auth);
  if (!chain.ok) refusals.push("The chain reads this transaction differently: " + chain.problems.slice(0, 3).join("; "));

  return {
    ok: refusals.length === 0,
    refusals,
    proposal: p,
    record,
    slot,
    memberSet: ms ?? { threshold: 0, algorithmId: 0, publicKeys: [], members: [], version: "0" },
    summary,
    english: summary.messages.map(describeIntent),
    fee: `${summary.fee.amount.map(formatCoin).join(" + ") || "0 QOR"} (gas ${summary.fee.gasLimit})`,
    flags,
    critical: hasCritical(flags),
    chainLines: chain.chain,
    chainAgrees: chain.ok,
    fingerprint: proposalFingerprint(p),
    // Only a stored signature that verifies on this phone counts. Never take the relay's word for it.
    alreadySignedRound1: slot >= 0 && Boolean(record.pq[String(slot)]) && verifyRound1(p, opts.me.pqPublicKey, fromBase64(record.pq[String(slot)])),
    inRound2Set: p.classicalSigners.includes(slot),
    sealed: Boolean(record.sealed),
    intent: ic.intent,
    iAmProposer,
    crossCheck,
    waitingForProposer: waitingForProposer && refusals.length === 1,
    alarms: ms ? checkedAlarms(record, ms.publicKeys, p.treasury).filter((a) => a.slot !== slot) : [],
  };
}

/** Round 1. Refuses unless the review passed and any CRITICAL flag was confirmed with the phrase. */
export async function approveRound1(r: Review, me: MemberKeys, relay: RelayClient, typedPhrase = "") {
  if (!r.ok) throw new Error("Refusing to sign: " + r.refusals.join(" "));
  if (r.critical && typedPhrase.trim() !== CRITICAL_PHRASE) throw new Error(`Type "${CRITICAL_PHRASE}" to sign a CRITICAL transaction.`);
  const sig = signRound1(r.proposal, me.pqSecretKey);
  const auth = r.record.sealed ? signUpload(r.record.sealed, "pq", r.slot, sig, me.pqSecretKey) : undefined;
  return relay.postPq(r.record.id, r.slot, sig, auth);
}

/**
 * Round 2, if this member is in the agreed set and round 1 is complete. Checks the final body first.
 * Sealed proposals: the relay cannot build the final body, so the phone builds it from the post-quantum signatures
 * the relay froze at the threshold (every phone uses the same set), verifies each one, then signs. The phone whose
 * signature completes round 2 assembles the transaction and broadcasts it straight to the chain.
 */
export async function approveRound2(r: Review, me: MemberKeys, relay: RelayClient, chain?: ChainSocket): Promise<{ done: boolean; why?: string; hash?: string }> {
  // Same rule as round 1: a review that refused means no signature, whatever screen asked for it.
  if (!r.ok) throw new Error("Refusing to sign: " + r.refusals.join(" "));
  if (!r.inRound2Set) return { done: false, why: "You are not in the round-2 set for this proposal." };
  const rec = await relay.get(r.record.id);
  let fb: Uint8Array;
  if (r.sealed) {
    if (!rec.pqSlots) return { done: false, why: "Waiting for enough post-quantum signatures." };
    fb = finalBodyBytes(r.proposal, r.memberSet.publicKeys.length, new Map(rec.pqSlots.map((s) => [s, fromBase64(rec.pq[String(s)] ?? "")] as const)));
  } else {
    if (!rec.finalBody) return { done: false, why: "Waiting for enough post-quantum signatures." };
    fb = fromBase64(rec.finalBody);
  }
  const probs = checkFinalBody(r.proposal, fb, r.memberSet.publicKeys, r.memberSet.threshold);
  if (probs.length) throw new Error("Refusing round 2: " + probs.join("; "));
  if (!rec.classical[String(r.slot)]) {
    const wallet = await DirectSecp256k1Wallet.fromKey(me.classicalPrivateKey, "qor");
    const { signature } = await wallet.signDirect(me.address, round2SignDoc(r.proposal, fb));
    const sig = fromBase64(signature.signature);
    await relay.postClassical(r.record.id, r.slot, sig, r.record.sealed ? signUpload(r.record.sealed, "classical", r.slot, sig, me.pqSecretKey) : undefined);
  }
  if (!r.sealed || !chain) return { done: true };
  // Sealed: broadcast once every agreed member has signed round 2.
  const now = await relay.get(r.record.id);
  if (now.broadcast?.hash) return { done: true, hash: now.broadcast.hash };
  if (!r.proposal.classicalSigners.every((s) => now.classical[String(s)])) return { done: true };
  const sigs = new Map(r.proposal.classicalSigners.map((s) => [s, fromBase64(now.classical[String(s)])] as const));
  const tx = await broadcastTx(chain, assembleProposal(r.proposal, fb, sigs));
  if (tx.code !== 0) throw new Error(`The chain refused the transaction: code ${tx.code} ${tx.log}`);
  for (let i = 0; i < 20; i++) {
    await new Promise((ok) => setTimeout(ok, 2500));
    const inBlock = await txByHash(chain, tx.hash);
    if (inBlock) {
      await relay.reportBroadcast(r.record.id, tx.hash).catch(() => {});
      if (inBlock.code !== 0) throw new Error(`Failed in block ${inBlock.height}: code ${inBlock.code} ${inBlock.log}`);
      return { done: true, hash: tx.hash };
    }
  }
  return { done: true, hash: tx.hash };
}

/** Seal a proposal to every member. Each member's card (from the relay) is checked against their keys on chain. */
export async function sealForMembers(p: Proposal, ms: ChainMemberSet, relay: RelayClient, chain: ChainSocket): Promise<SealedProposal> {
  const infos = await Promise.all(ms.members.map(async (address, i) => ({
    address,
    pqPublicKey: ms.publicKeys[i],
    kem: await fetchKemKey(chain, address),
    card: (await relay.card(address).catch(() => null))?.card ?? null,
  })));
  const { recipients, problems } = sealRecipients(p.chainId, infos);
  if (problems.length) throw new Error("Cannot seal: " + problems.join("; ") + ". Turn off sealing, or ask that member to register their key.");
  return sealProposal(p, recipients);
}
