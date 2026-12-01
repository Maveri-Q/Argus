// A setup proposal: a new treasury registers its post-quantum member set, with no script and no one in the middle.
//
// How a treasury starts on QoreChain:
//   1. The members' classical keys make a k-of-n multisig. That key fixes the treasury's address (makeTreasuryKey).
//   2. Someone sends the address some QOR, so the account exists on chain (it gets an account number).
//   3. The treasury sends MsgRegisterPQCMultisig with every member's ML-DSA-87 key. The chain lets this one message
//      through with classical signatures only (k of the members), because there is no post-quantum member set yet.
//      After it, every transaction needs k post-quantum signatures too.
//
// Step 3 is the setup proposal. Members sign it on their phones with SIGN_MODE_DIRECT, like round 2 of a payment.
// There is no round 1: there are no post-quantum keys on the treasury to sign with yet.
//
// Every key comes from the chain, never from the proposal: each member's classical key from their account, each
// member's ML-DSA-87 key from the PQC module. A phone rebuilds the treasury address from those keys, so a setup
// that registers a stranger's key, or a key the member does not hold, is refused.
import { TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { BinaryWriter } from "cosmjs-types/binary";
import { QueryAccountResponse } from "cosmjs-types/cosmos/auth/v1beta1/query";
import { BaseAccount } from "cosmjs-types/cosmos/auth/v1beta1/auth";
import { PubKey as Secp256k1PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { Secp256k1, Secp256k1Signature } from "@cosmjs/crypto";
import { fromBase64, toBase64, toHex, fromBech32 } from "@cosmjs/encoding";
import { sha256 } from "@noble/hashes/sha2.js";
import { MsgRegisterPQCMultisig } from "./proto/multisig.ts";
import { ALGORITHM_ML_DSA_87, multisigDirectAuthInfo, directSignDocBytes, assembleMultisigTx, normaliseSignerSet, sharedMemberKeys } from "./multisig.ts";
import { makeTreasuryKey, type TreasuryKey } from "./treasury.ts";
import { fingerprint, type Fingerprint } from "./fingerprint.ts";
import { MSG_REGISTER_PQC_MULTISIG } from "./decode.ts";
import { GAS_PRICE_UQOR, type Proposal } from "./proposal.ts";
import { fetchMemberSet, txByHash, type ChainSocket } from "./chain.ts";
import { fetchPqKey, fetchBaseAccount, sendOwnTx } from "./join.ts";
import type { MemberKeys, RelayClient, RelayRecord } from "./signer.ts";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { pqcSign, pqcVerify } from "@qorechain/sdk";

export const SETUP_MAX_MEMBERS = 10;
/** A setup never needs more than this fee. Anything above is refused (it would only waste the treasury's QOR). */
export const SETUP_MAX_FEE_UQOR = 1_000_000n;
/** Measured on diana: 237,946 gas for 3 members. Each member adds a 2,592-byte key. */
export const setupGas = (members: number) => BigInt(150_000 + 60_000 * members);
/** What a new treasury needs before setup: the fee, with room to spare. */
export const SETUP_MIN_FUNDING_UQOR = 300_000n;

export interface SetupPlan {
  members: string[]; // qor1 addresses, in the multisig's member order
  threshold: number;
}
export interface SetupProposal extends Proposal {
  setup: SetupPlan;
}
export const isSetup = (p: Proposal | undefined | null): p is SetupProposal => Boolean(p && (p as SetupProposal).setup);

export interface MemberOnChain {
  address: string;
  classical: Uint8Array | null; // compressed secp256k1, from the member's own account
  pq: Uint8Array | null; // ML-DSA-87, from the PQC module
  problem: string | null; // why this member cannot be in a treasury yet, in plain words
}

/** A member's two public keys, read from the chain. Never throws for a member who has not joined: it says why. */
export async function fetchMemberOnChain(c: ChainSocket, address: string): Promise<MemberOnChain> {
  const none = (problem: string): MemberOnChain => ({ address, classical: null, pq: null, problem });
  try {
    if (fromBech32(address, 90).prefix !== "qor" || fromBech32(address, 90).data.length !== 20) return none("is not a qor1 account address");
  } catch {
    return none("is not a valid qor1 address");
  }
  const r = await c.abciQuery("/cosmos.auth.v1beta1.Query/Account", new BinaryWriter().uint32(10).string(address).finish());
  if (r.code !== 0) {
    if (/not found/i.test(r.log)) return none("has no QOR yet, so it is not on chain. Open Argus Eye and join first.");
    throw new Error(`account query: code ${r.code} ${r.log}`);
  }
  const any = QueryAccountResponse.decode(r.value).account;
  if (!any || any.typeUrl !== "/cosmos.auth.v1beta1.BaseAccount") return none("is not a personal account");
  const acc = BaseAccount.decode(any.value);
  if (acc.address !== address) throw new Error("the chain answered for a different address");
  if (!acc.pubKey) return none("has not signed anything yet. Open Argus Eye and finish joining.");
  if (acc.pubKey.typeUrl !== "/cosmos.crypto.secp256k1.PubKey") return none("uses a key type Argus does not support (a treasury or an EVM key)");
  const classical = Secp256k1PubKey.decode(acc.pubKey.value).key;
  const pq = await fetchPqKey(c, address);
  if (!pq) return { address, classical, pq: null, problem: "has no post-quantum key on chain yet. Open Argus Eye and finish joining." };
  return { address, classical, pq, problem: null };
}

/** The treasury these members make, or why they cannot make one. Members may come in any order. */
export function planTreasury(members: MemberOnChain[], threshold: number): { key: TreasuryKey | null; ordered: MemberOnChain[]; problems: string[] } {
  const problems: string[] = [];
  const n = members.length;
  if (n < 2) problems.push("A treasury needs at least 2 members.");
  if (n > SETUP_MAX_MEMBERS) problems.push(`A treasury can have at most ${SETUP_MAX_MEMBERS} members here.`);
  if (!Number.isInteger(threshold) || threshold < 2 || threshold > Math.max(n, 2))
    problems.push(`The number of signatures needed must be between 2 and ${Math.max(n, 2)}.`);
  const seen = new Set<string>();
  for (const m of members) {
    if (seen.has(m.address)) problems.push(`${m.address} is listed twice.`);
    seen.add(m.address);
    if (m.problem) problems.push(`${m.address} ${m.problem}`);
  }
  const pqs = members.map((m) => m.pq ?? new Uint8Array());
  for (const [a, b] of sharedMemberKeys(pqs))
    problems.push(`${members[a].address} and ${members[b].address} have the same post-quantum key. The chain would count them as one signer.`);
  const cls = members.map((m) => (m.classical ? toHex(m.classical) : ""));
  cls.forEach((k, i) => { if (k && cls.indexOf(k) !== i) problems.push(`${members[cls.indexOf(k)].address} and ${members[i].address} have the same classical key.`); });
  if (problems.length) return { key: null, ordered: [], problems };
  const key = makeTreasuryKey(members.map((m) => m.classical!), threshold);
  const ordered = key.memberOrder.map((a) => members.find((m) => m.address === a)!);
  return { key, ordered, problems };
}

/** The registration message: every member's ML-DSA-87 key from the chain, in member order. */
export function setupMessage(treasury: string, ordered: MemberOnChain[], threshold: number) {
  return {
    typeUrl: MSG_REGISTER_PQC_MULTISIG,
    value: MsgRegisterPQCMultisig.encode({
      sender: treasury,
      algorithmId: ALGORITHM_ML_DSA_87,
      threshold,
      publicKeys: ordered.map((m) => m.pq!),
      // The chain accepts the set without proofs (each key was already registered with its own proof when the
      // member joined). Argus checks instead that every key is the member's registered key.
      proofsOfPossession: ordered.map(() => new Uint8Array(0)),
    }).finish(),
  };
}

/** Build the setup proposal. signers = member slots (member order) who will sign; exactly `threshold` of them. */
export function buildSetupProposal(o: {
  chainId: string;
  members: MemberOnChain[];
  threshold: number;
  accountNumber: bigint;
  sequence: bigint;
  signers?: number[];
  title?: string;
}): SetupProposal {
  const plan = planTreasury(o.members, o.threshold);
  if (!plan.key) throw new Error(plan.problems.join(" "));
  const set = normaliseSignerSet(plan.ordered.length, o.signers ?? [...Array(o.threshold).keys()]);
  if (set.length !== o.threshold) throw new Error(`Pick exactly ${o.threshold} members to sign.`);
  const gas = setupGas(plan.ordered.length);
  const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(Number(gas) * GAS_PRICE_UQOR)) }], gasLimit: gas, payer: "", granter: "" };
  const body = TxBody.encode(TxBody.fromPartial({ messages: [setupMessage(plan.key.address, plan.ordered, o.threshold)], memo: "argus: register the treasury's post-quantum member set" })).finish();
  return {
    v: 1,
    chainId: o.chainId,
    treasury: plan.key.address,
    accountNumber: o.accountNumber.toString(),
    sequence: o.sequence.toString(),
    bodyBytes: toBase64(body),
    authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(plan.key.pubkey, set, o.sequence, fee)).finish()),
    classicalSigners: set,
    title: o.title ?? "Set up the treasury",
    setup: { members: plan.key.memberOrder, threshold: o.threshold },
  };
}

/** The exact bytes each member's classical key signs (SIGN_MODE_DIRECT). */
export const setupSignBytes = (p: Proposal): Uint8Array =>
  directSignDocBytes(fromBase64(p.bodyBytes), fromBase64(p.authInfoBytes), p.chainId, BigInt(p.accountNumber));
/** Setup id = SHA-256 of the sign doc, hex: the very hash each member's key signs. */
export const setupId = (p: Proposal): string => toHex(sha256(setupSignBytes(p)));
export const setupFingerprint = (p: Proposal): Fingerprint => fingerprint(setupSignBytes(p));
export const setupSignDoc = (p: Proposal): SignDoc => SignDoc.decode(setupSignBytes(p));

/**
 * Everything that must hold before anyone signs or stores a setup. members = each address in p.setup.members, read
 * from the chain (fetchMemberOnChain), in that order. Returns problems in plain words; empty = fine.
 */
export function checkSetupProposal(
  p: SetupProposal,
  ctx: { chainId: string; accountNumber: bigint; sequence: bigint; memberSetExists: boolean; members: MemberOnChain[] },
): string[] {
  const out: string[] = [];
  if (p.v !== 1) out.push(`unknown proposal version ${p.v}`);
  if (p.chainId !== ctx.chainId) out.push(`this setup is for chain ${p.chainId}, not ${ctx.chainId}`);
  if (ctx.memberSetExists) out.push("this treasury already has a post-quantum member set");
  if (BigInt(p.accountNumber) !== ctx.accountNumber) out.push("account number does not match the chain");
  if (BigInt(p.sequence) !== ctx.sequence) out.push(`sequence ${p.sequence} is not the treasury's next (${ctx.sequence})`);
  const s = p.setup;
  if (!s || !Array.isArray(s.members) || ctx.members.length !== s.members.length || ctx.members.some((m, i) => m.address !== s.members[i]))
    return [...out, "the member list does not match the keys read from the chain"];
  const plan = planTreasury(ctx.members, s.threshold);
  if (!plan.key) return [...out, ...plan.problems];
  if (plan.key.address !== p.treasury) out.push("these members' keys make a different treasury address");
  if (plan.key.memberOrder.join() !== s.members.join()) out.push("the members are not in the multisig's order");

  let body: TxBody;
  try {
    body = TxBody.decode(fromBase64(p.bodyBytes));
  } catch {
    return [...out, "the body does not decode"];
  }
  if (body.messages.length !== 1 || body.messages[0].typeUrl !== MSG_REGISTER_PQC_MULTISIG) out.push("a setup must hold exactly one message: the member set registration");
  if (body.extensionOptions.length || body.nonCriticalExtensionOptions.length) out.push("a setup must not carry extensions");
  if (body.timeoutHeight !== 0n) out.push("a setup must not set a timeout height");
  if (new TextEncoder().encode(body.memo).length > 256) out.push("the memo is longer than the chain allows");
  if (!out.length) {
    const m = MsgRegisterPQCMultisig.decode(body.messages[0].value);
    if (m.sender !== p.treasury) out.push("the registration is not sent by this treasury");
    if (Number(m.algorithmId) !== ALGORITHM_ML_DSA_87) out.push("the registration is not ML-DSA-87");
    if (m.threshold !== s.threshold) out.push(`the registration says ${m.threshold} signatures, the setup says ${s.threshold}`);
    if (m.publicKeys.length !== ctx.members.length || m.publicKeys.some((k, i) => toHex(k) !== toHex(ctx.members[i].pq!)))
      out.push("the post-quantum keys are not the members' keys on chain");
    if (m.proofsOfPossession.length !== ctx.members.length || m.proofsOfPossession.some((x) => x.length !== 0))
      out.push("unexpected proofs in the registration");
    // Re-encode: the bytes must be exactly what Argus builds, so nothing hides in unknown fields.
    if (toHex(TxBody.encode(TxBody.fromPartial({ messages: [setupMessage(p.treasury, ctx.members, s.threshold)], memo: body.memo })).finish()) !== toHex(fromBase64(p.bodyBytes)))
      out.push("the body is not encoded the standard way");
  }

  let auth: AuthInfo;
  try {
    auth = AuthInfo.decode(fromBase64(p.authInfoBytes));
  } catch {
    return [...out, "the auth info does not decode"];
  }
  let set: number[] = [];
  try {
    set = normaliseSignerSet(s.members.length, p.classicalSigners);
  } catch (e: any) {
    out.push(e.message);
  }
  if (set.length !== s.threshold) out.push(`exactly ${s.threshold} members must sign`);
  const fee = auth.fee;
  if (!fee || fee.amount.length !== 1 || fee.amount[0].denom !== "uqor") out.push("the fee must be paid in QOR");
  else if (BigInt(fee.amount[0].amount) > SETUP_MAX_FEE_UQOR) out.push(`the fee is ${Number(fee.amount[0].amount) / 1e6} QOR, more than a setup needs`);
  if (fee && (fee.payer || fee.granter)) out.push("someone else pays or grants the fee");
  if (auth.tip) out.push("a setup must not carry a tip");
  if (fee && set.length === s.threshold) {
    const want = AuthInfo.encode(multisigDirectAuthInfo(plan.key.pubkey, set, ctx.sequence, fee)).finish();
    if (toHex(want) !== toHex(fromBase64(p.authInfoBytes))) out.push("the auth info is not this treasury's multisig key with the agreed signers");
  }
  return out;
}

/** True if sig is this classical key's SIGN_MODE_DIRECT signature over the setup. */
export async function verifySetupSignature(p: Proposal, classicalKey: Uint8Array, sig: Uint8Array): Promise<boolean> {
  try {
    return await Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(sig), sha256(setupSignBytes(p)), classicalKey);
  } catch {
    return false;
  }
}

/** The broadcastable tx, from exactly the agreed signers' signatures (keyed by member slot). */
export function assembleSetup(p: Proposal, sigs: Map<number, Uint8Array>): Uint8Array {
  const set = [...p.classicalSigners].sort((a, b) => a - b);
  for (const s of set) if (!sigs.has(s)) throw new Error(`missing a signature from member ${s + 1}`);
  if (sigs.size !== set.length) throw new Error("signatures from members outside the agreed set");
  return assembleMultisigTx(fromBase64(p.bodyBytes), fromBase64(p.authInfoBytes), set.map((s) => sigs.get(s)!));
}

// ---------- on a phone

export interface SetupReview {
  ok: boolean; // false = the phone must not sign
  refusals: string[];
  proposal: SetupProposal;
  record: RelayRecord;
  slot: number; // this member's place in the member order, -1 if not a member
  threshold: number;
  members: string[];
  fee: string;
  fingerprint: Fingerprint;
  inSignerSet: boolean;
  alreadySigned: boolean;
  /** The member set is on chain already: the setup is done (by this proposal or another). */
  done: boolean;
}

/** Run every setup check against the chain. Never throws for a bad setup: ok=false with the reasons. */
export async function reviewSetup(opts: { id: string; relay: RelayClient; chain: ChainSocket; chainId: string; me: MemberKeys }): Promise<SetupReview> {
  const record = await opts.relay.get(opts.id);
  const p = record.proposal;
  if (!isSetup(p)) throw new Error("This is not a treasury setup.");
  const refusals: string[] = [];
  if (setupId(p) !== opts.id) refusals.push("These bytes do not match the link you opened. Someone changed them.");
  const acc = await fetchBaseAccount(opts.chain, p.treasury);
  const ms = await fetchMemberSet(opts.chain, p.treasury);
  const members = await Promise.all(p.setup.members.map((a) => fetchMemberOnChain(opts.chain, a)));
  if (!acc) refusals.push("The treasury has no QOR yet, so it is not on chain.");
  else if (!ms) refusals.push(...checkSetupProposal(p, { chainId: opts.chainId, accountNumber: acc.accountNumber, sequence: acc.sequence, memberSetExists: false, members }));
  const slot = p.setup.members.indexOf(opts.me.address);
  if (slot < 0) refusals.push("You are not a member of this treasury.");
  else {
    const mine = members[slot];
    if (!mine.classical || toHex(mine.classical) !== toHex(opts.me.classicalPublicKey)) refusals.push("Your classical key on chain is not this phone's key.");
    if (!mine.pq || toHex(mine.pq) !== toHex(opts.me.pqPublicKey)) refusals.push("Your post-quantum key on chain is not this phone's key. You would be locked out of this treasury.");
  }
  const sig = slot >= 0 ? record.classical[String(slot)] : undefined;
  const alreadySigned = Boolean(sig) && (await verifySetupSignature(p, opts.me.classicalPublicKey, fromBase64(sig!)));
  const fee = AuthInfo.decode(fromBase64(p.authInfoBytes)).fee?.amount?.[0];
  return {
    ok: refusals.length === 0 && !ms,
    refusals: ms ? [] : refusals,
    proposal: p,
    record,
    slot,
    threshold: p.setup.threshold,
    members: p.setup.members,
    fee: fee ? `${Number(fee.amount) / 1e6} QOR` : "none",
    fingerprint: setupFingerprint(p),
    inSignerSet: p.classicalSigners.includes(slot),
    alreadySigned,
    done: Boolean(ms),
  };
}

/** Sign a setup that passed review. If this signature is the last one, ask the relay to send it, and wait for the block. */
export async function approveSetup(r: SetupReview, me: MemberKeys, relay: RelayClient, chain: ChainSocket): Promise<{ hash?: string; waiting: number }> {
  if (!r.ok) throw new Error("Refusing to sign: " + r.refusals.join(" "));
  if (!r.inSignerSet) throw new Error("You are not one of the members agreed to sign this setup.");
  if (!r.alreadySigned) {
    const wallet = await DirectSecp256k1Wallet.fromKey(me.classicalPrivateKey, "qor");
    const { signature } = await wallet.signDirect(me.address, setupSignDoc(r.proposal));
    await relay.postClassical(r.record.id, r.slot, fromBase64(signature.signature));
  }
  const now = await relay.get(r.record.id);
  const waiting = r.proposal.classicalSigners.filter((s) => !now.classical[String(s)]).length;
  if (!now.txBytes) return { waiting };
  const b = now.broadcast?.code === 0 ? now.broadcast : await relay.broadcast(r.record.id);
  if (b.code !== 0) throw new Error(`The chain refused the setup: code ${b.code} ${b.rawLog ?? ""}`);
  for (let i = 0; i < 20; i++) {
    const t = await txByHash(chain, b.hash);
    if (t) {
      if (t.code !== 0) throw new Error(`The setup failed in block ${t.height}: code ${t.code} ${t.log}`);
      return { hash: b.hash, waiting: 0 };
    }
    await new Promise((ok) => setTimeout(ok, 2500));
  }
  return { hash: b.hash, waiting: 0 };
}

/** Send QOR from this member's own account, to give a new treasury its first QOR. */
export function fundTreasury(c: ChainSocket, chainId: string, me: MemberKeys, treasury: string, uqor: bigint): Promise<string> {
  const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: me.address, toAddress: treasury, amount: [{ denom: "uqor", amount: uqor.toString() }] }).finish() };
  return sendOwnTx(c, chainId, me, msg, "argus: first QOR for a new treasury", "hybrid");
}

// ---------- invite rooms: collect the members without anyone typing an address
//
// The organiser opens a room on the dashboard and shares its link. Each member's phone adds itself by signing
// roomJoinBytes with its ML-DSA-87 key; the relay checks that signature against the key on chain. When everyone is
// in, the organiser closes the list and picks how many signatures are needed. Every phone then rebuilds the treasury
// from the chain itself (planTreasury), so the relay cannot slip in a member.

export interface Room {
  id: string;
  createdAt: string;
  members: string[]; // in the order they joined
  plan: { members: string[]; threshold: number; treasury: string } | null; // members in multisig order
}
export const roomJoinBytes = (chainId: string, roomId: string, address: string) =>
  new TextEncoder().encode(`argus-room-v1\n${chainId}\n${roomId}\n${address}`);
export const ROOM_ID = /^[0-9a-f]{32}$/;
export function signRoomJoin(chainId: string, roomId: string, me: MemberKeys): Uint8Array {
  return pqcSign(me.pqSecretKey, roomJoinBytes(chainId, roomId, me.address));
}
export function verifyRoomJoin(chainId: string, roomId: string, address: string, pqKey: Uint8Array, sig: Uint8Array): boolean {
  try {
    return pqcVerify(pqKey, roomJoinBytes(chainId, roomId, address), sig);
  } catch {
    return false;
  }
}
