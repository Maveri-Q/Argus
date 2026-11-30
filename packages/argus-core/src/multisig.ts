// QoreChain k-of-n post-quantum multisig: the bytes, in TypeScript.
//
// Ground truth (qorechain-core): x/pqc/types/multisig.go and x/pqc/client/cli/multisig.go.
// Every function below names the Go function it mirrors. Keep them byte-for-byte identical.
//
// Flow for one transaction from the multisig:
//   1. build the unsigned TxBody + AuthInfo (fee, gas final)
//   2. every PQ member signs multisigSignBytes(...) with ML-DSA-87, independently, any order
//   3. combine: PQCMultisigSignature { algorithm_id 1, bitmap, signatures } -> body extension option
//   4. the agreed classical signer set signs SIGN_MODE_DIRECT over the final body + final auth info
//   5. assemble TxRaw with one MultiSignature, broadcast

import { TxBody, AuthInfo, SignDoc, TxRaw, ModeInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { CompactBitArray, MultiSignature } from "cosmjs-types/cosmos/crypto/multisig/v1beta1/multisig";
import type { Any } from "cosmjs-types/google/protobuf/any";
import type { Fee } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { encodePubkey } from "@cosmjs/proto-signing";
import type { MultisigThresholdPubkey } from "@cosmjs/amino";
import { PQCMultisigSignature } from "./proto/multisig.ts";

/** Go: types.MultisigSigTypeURL */
export const MULTISIG_SIG_TYPE_URL = "/qorechain.pqc.v1.PQCMultisigSignature";
/** Go: types.HybridSigTypeURL (single-signer extension, also stripped from B0) */
export const HYBRID_SIG_TYPE_URL = "/qorechain.pqc.v1.PQCHybridSignature";
/** Go: types.MultisigSignBytesDomain */
export const MULTISIG_SIGN_BYTES_DOMAIN = "qorechain-pqc-multisig-v1";
/** Go: AlgorithmDilithium5 (ML-DSA-87) */
export const ALGORITHM_ML_DSA_87 = 1;
/** Go: types.MaxPQCMultisigMembers */
export const MAX_PQC_MULTISIG_MEMBERS = 16;
export const ML_DSA_87_PUBLIC_KEY_SIZE = 2592;
export const ML_DSA_87_SIGNATURE_SIZE = 4627;

const enc = new TextEncoder();

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
function be64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, false);
  return b;
}
function be32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, false);
  return b;
}

/**
 * Go: types.MultisigSignBytes
 *   "qorechain-pqc-multisig-v1" ‖ BE64(len(chainID)) ‖ chainID ‖ BE64(account_number) ‖ BE64(sequence) ‖
 *   BE32(len(address)) ‖ address ‖ BE32(len(B0)) ‖ B0 ‖ BE32(len(A0)) ‖ A0
 */
export function multisigSignBytes(
  chainId: string,
  accountNumber: bigint,
  sequence: bigint,
  address: Uint8Array,
  b0: Uint8Array,
  a0: Uint8Array,
): Uint8Array {
  const chain = enc.encode(chainId);
  return concat([
    enc.encode(MULTISIG_SIGN_BYTES_DOMAIN),
    be64(BigInt(chain.length)),
    chain,
    be64(accountNumber),
    be64(sequence),
    be32(address.length),
    address,
    be32(b0.length),
    b0,
    be32(a0.length),
    a0,
  ]);
}

/** Go: types.MultisigBodyB0. The body without the hybrid or multisig extension, all else kept in order. */
export function multisigBodyB0(body: TxBody): Uint8Array {
  const cp: TxBody = {
    ...body,
    extensionOptions: body.extensionOptions.filter(
      (o) => o.typeUrl !== HYBRID_SIG_TYPE_URL && o.typeUrl !== MULTISIG_SIG_TYPE_URL,
    ),
  };
  return TxBody.encode(cp).finish();
}

/** Go: types.MultisigAuthInfoA0. The auth info without signer infos (fee and tip kept). */
export function multisigAuthInfoA0(authInfo: AuthInfo): Uint8Array {
  return AuthInfo.encode({ ...authInfo, signerInfos: [] }).finish();
}

/** Go: types.MultisigBitmapLen */
export function multisigBitmapLen(n: number): number {
  return Math.floor((n + 7) / 8);
}

/** Go: types.MultisigBitmap. Member i -> byte i/8, bit i%8, least significant bit first. */
export function multisigBitmap(n: number, members: number[]): Uint8Array {
  const bm = new Uint8Array(multisigBitmapLen(n));
  for (const i of members) {
    if (!Number.isInteger(i) || i < 0 || i >= n) throw new Error(`member ${i} is outside a set of ${n}`);
    const mask = 1 << i % 8;
    if (bm[i >> 3] & mask) throw new Error(`member ${i} given twice`);
    bm[i >> 3] |= mask;
  }
  return bm;
}

/** Go: PQCMultisigSignature.Signers. Indices the bitmap marks, ascending; strict like the chain. */
export function multisigSigners(bitmap: Uint8Array, n: number): number[] {
  if (bitmap.length !== multisigBitmapLen(n)) {
    throw new Error(`a set of ${n} members has a ${multisigBitmapLen(n)}-byte bitmap, got ${bitmap.length}`);
  }
  const out: number[] = [];
  for (let i = 0; i < bitmap.length * 8; i++) {
    if ((bitmap[i >> 3] & (1 << i % 8)) === 0) continue;
    if (i >= n) throw new Error(`bitmap marks member ${i} of a set of ${n}`);
    out.push(i);
  }
  return out;
}

/**
 * Members that share one post-quantum key, as pairs of member indices [first, later]. The chain counts a key once
 * (QoreChain team, 30 Nov 2026), so two members with the same key are one signer, not two. Empty keys (a member
 * with no usable key) are skipped: they can't sign at all.
 */
export function sharedMemberKeys(keys: Uint8Array[]): [number, number][] {
  const seen = new Map<string, number>();
  const out: [number, number][] = [];
  keys.forEach((k, i) => {
    if (!k || k.length === 0) return;
    const h = Array.from(k, (b) => b.toString(16).padStart(2, "0")).join("");
    const first = seen.get(h);
    if (first === undefined) seen.set(h, i);
    else out.push([first, i]);
  });
  return out;
}

/**
 * Go: cli.CombineMultisigSignatures (minus the verification, which callers do with the member keys).
 * Returns the extension option Any to put into TxBody.extensionOptions.
 */
export function buildMultisigExtension(n: number, sigsBySlot: Map<number, Uint8Array>): Any {
  const slots = [...sigsBySlot.keys()].sort((a, b) => a - b);
  if (slots.length === 0) throw new Error("no member signatures");
  for (const s of slots) {
    if (sigsBySlot.get(s)!.length !== ML_DSA_87_SIGNATURE_SIZE) {
      throw new Error(`member ${s}: an ML-DSA-87 signature is ${ML_DSA_87_SIGNATURE_SIZE} bytes`);
    }
  }
  const value = PQCMultisigSignature.encode({
    algorithmId: ALGORITHM_ML_DSA_87,
    bitmap: multisigBitmap(n, slots),
    signatures: slots.map((s) => sigsBySlot.get(s)!),
  }).finish();
  return { typeUrl: MULTISIG_SIG_TYPE_URL, value };
}

/**
 * Cosmos CompactBitArray (cosmos-sdk crypto/types/compact_bit_array.go).
 * NOTE: most significant bit first: index i -> elems[i/8] bit (7 - i%8).
 * This is the opposite bit order of the PQC multisig bitmap above.
 */
export function compactBitArray(n: number, set: number[]): CompactBitArray {
  const elems = new Uint8Array(Math.floor((n + 7) / 8));
  for (const i of set) {
    if (i < 0 || i >= n) throw new Error(`index ${i} outside ${n}`);
    elems[i >> 3] |= 1 << (7 - (i % 8));
  }
  return { extraBitsStored: n % 8, elems };
}

/** Parse and sort the agreed classical signer set (Go: cli.parseSignerSet). */
export function normaliseSignerSet(n: number, signers: number[]): number[] {
  const seen = new Set<number>();
  for (const i of signers) {
    if (!Number.isInteger(i) || i < 0 || i >= n || seen.has(i)) throw new Error(`bad or repeated signer index ${i}`);
    seen.add(i);
  }
  return [...seen].sort((a, b) => a - b);
}

/**
 * Go: cli.MultisigDirectAuthInfo. The final auth info every classical member signs in SIGN_MODE_DIRECT.
 */
export function multisigDirectAuthInfo(
  pubkey: MultisigThresholdPubkey,
  signers: number[],
  sequence: bigint,
  fee: Fee,
  tip?: AuthInfo["tip"],
): AuthInfo {
  const n = pubkey.value.pubkeys.length;
  const set = normaliseSignerSet(n, signers);
  const multi: ModeInfo = {
    multi: {
      bitarray: compactBitArray(n, set),
      modeInfos: set.map(() => ({ single: { mode: SignMode.SIGN_MODE_DIRECT } })),
    },
  };
  return {
    signerInfos: [{ publicKey: encodePubkey(pubkey), modeInfo: multi, sequence }],
    fee,
    tip,
  };
}

/** SIGN_MODE_DIRECT sign doc bytes (Go: cli.classicalSignDoc). */
export function directSignDocBytes(
  bodyBytes: Uint8Array,
  authInfoBytes: Uint8Array,
  chainId: string,
  accountNumber: bigint,
): Uint8Array {
  return SignDoc.encode({ bodyBytes, authInfoBytes, chainId, accountNumber }).finish();
}

/** Go: cli.getCmdMultisigAssemble. Classical signatures in ascending signer order -> TxRaw bytes. */
export function assembleMultisigTx(
  bodyBytes: Uint8Array,
  authInfoBytes: Uint8Array,
  classicalSigsInSignerOrder: Uint8Array[],
): Uint8Array {
  const multi = MultiSignature.encode({ signatures: classicalSigsInSignerOrder }).finish();
  return TxRaw.encode({ bodyBytes, authInfoBytes, signatures: [multi] }).finish();
}

/**
 * Everything the PQ members need, computed once from an unsigned body + fee.
 * The body must carry no extension yet (Go: multisig-sign refuses one).
 */
export function pqMultisigSigningPayload(opts: {
  chainId: string;
  accountNumber: bigint;
  sequence: bigint;
  address: Uint8Array;
  body: TxBody;
  fee: Fee;
  tip?: AuthInfo["tip"];
}): { b0: Uint8Array; a0: Uint8Array; signBytes: Uint8Array } {
  if (opts.body.extensionOptions.length > 0) throw new Error("sign the body as generated, before any extension");
  const b0 = multisigBodyB0(opts.body);
  const a0 = multisigAuthInfoA0({ signerInfos: [], fee: opts.fee, tip: opts.tip });
  const signBytes = multisigSignBytes(opts.chainId, opts.accountNumber, opts.sequence, opts.address, b0, a0);
  return { b0, a0, signBytes };
}

/**
 * Go: types.MultisigMemberPossessionSignBytes. What a member key signs to consent to membership:
 *   "qorechain-pqc-multisig-pop-v1|" ‖ chainID ‖ "|" ‖ BE32(algorithmID) ‖ "|" ‖ account ‖ "|" ‖ pub
 */
export function multisigMemberPossessionSignBytes(
  chainId: string,
  algorithmId: number,
  account: string,
  pub: Uint8Array,
): Uint8Array {
  const bar = enc.encode("|");
  return concat([
    enc.encode("qorechain-pqc-multisig-pop-v1|"),
    enc.encode(chainId),
    bar,
    be32(algorithmId),
    bar,
    enc.encode(account),
    bar,
    pub,
  ]);
}
