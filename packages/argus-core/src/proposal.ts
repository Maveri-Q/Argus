// A proposal: one unsigned treasury transaction, as the dashboard hands it to the phones.
//
// Two rounds, because of how QoreChain's multisig works:
//   Round 1 (post-quantum). Each member's phone checks the proposal and signs MultisigSignBytes with
//     ML-DSA-87. The phone shows the 4-word fingerprint of those bytes. The proposal id IS that hash.
//   Round 2 (classical). Once enough PQ signatures exist, the extension goes into the body. The agreed
//     classical signers sign SIGN_MODE_DIRECT over the final body. Their phones only do this if the final
//     body is the approved body plus nothing but the multisig extension (checkFinalBody), so round 2
//     cannot sneak in a change.
import { TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { encodePubkey } from "@cosmjs/proto-signing";
import type { MultisigThresholdPubkey } from "@cosmjs/amino";
import { fromBase64, toBase64, fromBech32, toHex } from "@cosmjs/encoding";
import { sha256 } from "@noble/hashes/sha2.js";
import { pqcSign, pqcVerify } from "@qorechain/sdk";
import {
  multisigBodyB0,
  multisigAuthInfoA0,
  multisigSignBytes,
  multisigSigners,
  compactBitArray,
  normaliseSignerSet,
  buildMultisigExtension,
  directSignDocBytes,
  assembleMultisigTx,
  MULTISIG_SIG_TYPE_URL,
  multisigDirectAuthInfo,
  ALGORITHM_ML_DSA_87,
  sharedMemberKeys,
} from "./multisig.ts";
import { PQCMultisigSignature } from "./proto/multisig.ts";
import { fingerprint, type Fingerprint } from "./fingerprint.ts";

export interface Proposal {
  v: 1;
  chainId: string;
  treasury: string; // qor1 address of the multisig
  accountNumber: string;
  sequence: string;
  bodyBytes: string; // base64, TxBody with no extension options
  authInfoBytes: string; // base64, final DIRECT multisig auth info (fee + agreed classical signer set)
  classicalSigners: number[]; // member slots that give round-2 signatures
  title?: string;
}

const bytes = (b64: string) => fromBase64(b64);

/** The exact bytes every member signs in round 1 (Go: MultisigSignBytes over B0/A0). */
export function proposalSignBytes(p: Proposal): Uint8Array {
  const body = TxBody.decode(bytes(p.bodyBytes));
  const auth = AuthInfo.decode(bytes(p.authInfoBytes));
  return multisigSignBytes(
    p.chainId,
    BigInt(p.accountNumber),
    BigInt(p.sequence),
    fromBech32(p.treasury, 90).data,
    multisigBodyB0(body),
    multisigAuthInfoA0(auth),
  );
}

/** Proposal id = SHA-256 of the sign bytes, hex. The QR on the dashboard carries it. */
export const proposalId = (p: Proposal): string => toHex(sha256(proposalSignBytes(p)));
export const proposalFingerprint = (p: Proposal): Fingerprint => fingerprint(proposalSignBytes(p));

/**
 * Everything that must hold before a phone signs round 1. Returns problems in plain words; empty = fine.
 * The phone gets the treasury key and the chain's account numbers itself, not from the proposal.
 */
export function checkProposal(
  p: Proposal,
  treasuryPubkey: MultisigThresholdPubkey,
  chain: { chainId: string; accountNumber: bigint; sequence: bigint },
): string[] {
  const out: string[] = [];
  if (p.v !== 1) out.push(`unknown proposal version ${p.v}`);
  if (p.chainId !== chain.chainId) out.push(`proposal is for chain ${p.chainId}, not ${chain.chainId}`);
  if (BigInt(p.accountNumber) !== chain.accountNumber) out.push("account number does not match the chain");
  if (BigInt(p.sequence) !== chain.sequence) out.push(`sequence ${p.sequence} is not the treasury's next (${chain.sequence})`);
  const body = TxBody.decode(bytes(p.bodyBytes));
  if (body.extensionOptions.length) out.push("the body already carries an extension");
  const auth = AuthInfo.decode(bytes(p.authInfoBytes));
  if (auth.signerInfos.length !== 1) out.push("auth info must have exactly one signer (the treasury)");
  const si = auth.signerInfos[0];
  if (si) {
    const want = encodePubkey(treasuryPubkey);
    if (!si.publicKey || si.publicKey.typeUrl !== want.typeUrl || toHex(si.publicKey.value) !== toHex(want.value))
      out.push("auth info signer is not this treasury's multisig key");
    if (si.sequence !== chain.sequence) out.push("auth info sequence does not match the chain");
    const n = treasuryPubkey.value.pubkeys.length;
    let set: number[] = [];
    try {
      set = normaliseSignerSet(n, p.classicalSigners);
    } catch (e: any) {
      out.push(e.message);
    }
    if (set.length !== Number(treasuryPubkey.value.threshold)) out.push(`round 2 needs exactly ${treasuryPubkey.value.threshold} classical signers`);
    const multi = si.modeInfo?.multi;
    const want2 = compactBitArray(n, set);
    if (!multi || toHex(multi.bitarray?.elems ?? new Uint8Array()) !== toHex(want2.elems) || multi.bitarray?.extraBitsStored !== want2.extraBitsStored)
      out.push("auth info signer set does not match classicalSigners");
    if (!multi || multi.modeInfos.length !== set.length || multi.modeInfos.some((m) => m.single?.mode !== SignMode.SIGN_MODE_DIRECT))
      out.push("auth info must use SIGN_MODE_DIRECT for every classical signer");
  }
  return out;
}

/** Round 1 on a phone: sign the proposal's bytes with the member's ML-DSA-87 secret key. */
export function signRound1(p: Proposal, pqSecretKey: Uint8Array): Uint8Array {
  return pqcSign(pqSecretKey, proposalSignBytes(p));
}
export function verifyRound1(p: Proposal, pqPublicKey: Uint8Array, sig: Uint8Array): boolean {
  try {
    return pqcVerify(pqPublicKey, proposalSignBytes(p), sig);
  } catch {
    return false;
  }
}

/** After round 1: the final body = approved body + the multisig extension. */
export function finalBodyBytes(p: Proposal, memberCount: number, sigsBySlot: Map<number, Uint8Array>): Uint8Array {
  const body = TxBody.decode(bytes(p.bodyBytes));
  body.extensionOptions = [buildMultisigExtension(memberCount, sigsBySlot)];
  return TxBody.encode(body).finish();
}

/**
 * Round 2 check on a phone: the final body must be the approved body with nothing added except one multisig
 * extension, and every PQ signature in it must verify. memberPqKeys are in member order, from the chain.
 */
export function checkFinalBody(p: Proposal, finalBody: Uint8Array, memberPqKeys: Uint8Array[], threshold: number): string[] {
  const out: string[] = [];
  const fb = TxBody.decode(finalBody);
  const approvedB0 = multisigBodyB0(TxBody.decode(bytes(p.bodyBytes)));
  if (toHex(multisigBodyB0(fb)) !== toHex(approvedB0)) out.push("the final body differs from the approved one");
  if (fb.extensionOptions.length !== 1 || fb.extensionOptions[0].typeUrl !== MULTISIG_SIG_TYPE_URL)
    out.push("the final body must carry exactly one multisig extension");
  if (fb.nonCriticalExtensionOptions.length !== TxBody.decode(bytes(p.bodyBytes)).nonCriticalExtensionOptions.length)
    out.push("non-critical extensions changed");
  if (out.length) return out;
  const ext = PQCMultisigSignature.decode(fb.extensionOptions[0].value);
  if (Number(ext.algorithmId) !== ALGORITHM_ML_DSA_87) out.push("extension is not ML-DSA-87");
  let slots: number[] = [];
  try {
    slots = multisigSigners(ext.bitmap, memberPqKeys.length);
  } catch (e: any) {
    return [...out, e.message];
  }
  const shared = sharedMemberKeys(slots.map((s) => memberPqKeys[s]));
  for (const [a, b] of shared) out.push(`members ${slots[a]} and ${slots[b]} share one post-quantum key, so the chain counts them once`);
  if (slots.length - shared.length < threshold) out.push(`only ${slots.length - shared.length} different post-quantum signers, ${threshold} needed`);
  if (slots.length !== ext.signatures.length) out.push("bitmap and signature count differ");
  slots.forEach((slot, i) => {
    if (!verifyRound1(p, memberPqKeys[slot], ext.signatures[i])) out.push(`member ${slot}'s post-quantum signature does not verify`);
  });
  // Exact re-encoding check: the body must be what we would build ourselves from these signatures.
  if (!out.length) {
    const mine = finalBodyBytes(p, memberPqKeys.length, new Map(slots.map((s, i) => [s, ext.signatures[i]])));
    if (toHex(mine) !== toHex(finalBody)) out.push("the final body is not encoded the standard way");
  }
  return out;
}

/** Round 2: the SIGN_MODE_DIRECT sign doc over the final body. */
export function round2SignDoc(p: Proposal, finalBody: Uint8Array): SignDoc {
  return SignDoc.decode(directSignDocBytes(finalBody, bytes(p.authInfoBytes), p.chainId, BigInt(p.accountNumber)));
}

/** Assemble the broadcastable tx. classicalSigs keyed by member slot; must be exactly the agreed set. */
export function assembleProposal(p: Proposal, finalBody: Uint8Array, classicalSigs: Map<number, Uint8Array>): Uint8Array {
  const set = [...p.classicalSigners].sort((a, b) => a - b);
  for (const s of set) if (!classicalSigs.has(s)) throw new Error(`missing round-2 signature from member ${s}`);
  if (classicalSigs.size !== set.length) throw new Error("round-2 signatures from members outside the agreed set");
  return assembleMultisigTx(finalBody, bytes(p.authInfoBytes), set.map((s) => classicalSigs.get(s)!));
}

export const encodeProposalBytes = (b: Uint8Array) => toBase64(b);

/** Observed minimum on diana: 0.15 uqor per unit of gas. */
export const GAS_PRICE_UQOR = 0.15;

/**
 * Build a proposal from the treasury's on-chain account. Gas cannot be simulated before the members sign
 * (the chain refuses an unsigned multisig tx), so callers pass a limit with headroom; unused gas is not refunded,
 * but on testnet the difference is a few hundredths of a QOR.
 */
export function buildProposal(o: {
  chainId: string;
  treasury: string;
  multisig: MultisigThresholdPubkey;
  accountNumber: bigint;
  sequence: bigint;
  messages: { typeUrl: string; value: Uint8Array }[];
  memo?: string;
  gas: bigint;
  classicalSigners: number[];
  title?: string;
}): Proposal {
  const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(Number(o.gas) * GAS_PRICE_UQOR)) }], gasLimit: o.gas, payer: "", granter: "" };
  const body = TxBody.encode(TxBody.fromPartial({ messages: o.messages, memo: o.memo ?? "" })).finish();
  const set = [...o.classicalSigners].sort((a, b) => a - b);
  return {
    v: 1,
    chainId: o.chainId,
    treasury: o.treasury,
    accountNumber: o.accountNumber.toString(),
    sequence: o.sequence.toString(),
    bodyBytes: toBase64(body),
    authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(o.multisig, set, o.sequence, fee)).finish()),
    classicalSigners: set,
    title: o.title,
  };
}
