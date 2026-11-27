// Sealed proposals (QoreSeal). A proposal can be encrypted to every member's ML-KEM-1024 key (combined with X25519),
// so the relay stores only ciphertext and public signatures. Only members' phones can read what is proposed.
//
// Trust: each member publishes a QoreSeal "recipient card" (signed with their classical and ML-DSA-87 keys).
// Before sealing, the card is checked against the member's ML-KEM key and ML-DSA key read from the chain itself,
// so a relay that hands out a fake card is caught. The envelope is bound (as AEAD data) to the treasury, the
// sequence and the proposal id, so a relay cannot move an envelope to another proposal.
//
// What the relay still sees: the treasury address, the sequence, the proposal id (a hash), who signed and when,
// and the envelope size. It does not see recipients, amounts, contracts or the memo.
import { BinaryReader, BinaryWriter } from "cosmjs-types/binary";
import { ALGORITHM_ML_KEM_1024, seal, open, envelopeToText, envelopeFromText, verifyRecipientCard, type SealKeyPair, type SealRecipient, type RecipientCard } from "@qorechain/qoreseal";
import type { ChainSocket } from "./chain.ts";
import { pqcSign, pqcVerify } from "@qorechain/sdk";
import { sha256 } from "@noble/hashes/sha2.js";
import { toHex } from "@cosmjs/encoding";
import { proposalId, type Proposal } from "./proposal.ts";

export const SEAL_PURPOSE = "argus-proposal-v1";

export interface ChainKemKey {
  address: string;
  algorithmId: number;
  algorithmName: string;
  publicKey: Uint8Array;
  registeredHeight: bigint;
}

/** QueryKEMKey over the RPC WebSocket (qorechain.pqc.v1.Query/KEMKey). Protobuf written by hand: 2 small messages. */
export async function fetchKemKey(c: ChainSocket, address: string): Promise<ChainKemKey | null> {
  const req = new BinaryWriter().uint32(10).string(address).finish();
  const v = await c.query("/qorechain.pqc.v1.Query/KEMKey", req);
  const r = new BinaryReader(v);
  let found = false;
  let key: Uint8Array | null = null;
  while (r.pos < r.len) {
    const tag = r.uint32();
    if (tag >>> 3 === 1) found = r.bool();
    else if (tag >>> 3 === 2) key = r.bytes();
    else r.skipType(tag & 7);
  }
  if (!found || !key) return null;
  const k = new BinaryReader(key);
  const out: ChainKemKey = { address: "", algorithmId: 0, algorithmName: "", publicKey: new Uint8Array(), registeredHeight: 0n };
  while (k.pos < k.len) {
    const tag = k.uint32();
    switch (tag >>> 3) {
      case 1: out.address = k.string(); break;
      case 2: out.algorithmId = k.uint32(); break;
      case 3: out.algorithmName = k.string(); break;
      case 4: out.publicKey = k.bytes(); break;
      case 5: out.registeredHeight = BigInt(k.int64().toString()); break;
      default: k.skipType(tag & 7);
    }
  }
  if (out.address !== address) throw new Error("the chain answered for a different address");
  if (out.algorithmId !== ALGORITHM_ML_KEM_1024) throw new Error(`unexpected KEM algorithm ${out.algorithmId} (${out.algorithmName})`);
  return out;
}

export interface MemberSealInfo {
  address: string;
  pqPublicKey: Uint8Array; // ML-DSA-87, from the chain's member set
  kem: ChainKemKey | null; // from the chain
  card: RecipientCard | null; // from the relay (untrusted until checked)
}

/** Check every member's card against the chain. Returns recipients in member order, or the problems. */
export function sealRecipients(chainId: string, members: MemberSealInfo[]): { recipients: SealRecipient[]; problems: string[] } {
  const recipients: SealRecipient[] = [];
  const problems: string[] = [];
  members.forEach((m, i) => {
    if (!m.kem) return problems.push(`member ${i + 1} has no encryption key on chain`);
    if (!m.card) return problems.push(`member ${i + 1} has not published a recipient card`);
    try {
      recipients.push(verifyRecipientCard({ card: m.card, chainId, address: m.address, pqPublicKey: m.pqPublicKey, mlkemPublicKey: m.kem.publicKey }));
    } catch (e: any) {
      problems.push(`member ${i + 1}'s card does not match the chain: ${e.message}`);
    }
  });
  return { recipients, problems };
}

/** What the envelope is bound to. Changing any of it makes the envelope refuse to open. */
export function sealAad(treasury: string, sequence: string, id: string): Uint8Array {
  return new TextEncoder().encode(`argus|${treasury}|${sequence}|${id}`);
}

export interface SealedProposal {
  v: 1;
  treasury: string;
  sequence: string;
  id: string; // proposalId of the plaintext proposal
  envelope: string; // QoreSeal text form
}

export function sealProposal(p: Proposal, recipients: SealRecipient[]): SealedProposal {
  if (!recipients.length) throw new Error("no recipients");
  const id = proposalId(p);
  const plaintext = new TextEncoder().encode(JSON.stringify(p));
  const env = seal({ chainId: p.chainId, purpose: SEAL_PURPOSE, recipients, plaintext, aad: sealAad(p.treasury, p.sequence, id) });
  return { v: 1, treasury: p.treasury, sequence: p.sequence, id, envelope: envelopeToText(env) };
}

/** Open on a member's phone. Throws unless it opens AND the inside matches the outside (treasury, sequence, id). */
export function openSealedProposal(s: SealedProposal, chainId: string, keys: SealKeyPair): Proposal {
  const pt = open({ chainId, purpose: SEAL_PURPOSE, envelope: envelopeFromText(s.envelope), keys, aad: sealAad(s.treasury, s.sequence, s.id) });
  const p = JSON.parse(new TextDecoder().decode(pt)) as Proposal;
  if (p.treasury !== s.treasury || p.sequence !== s.sequence) throw new Error("the sealed proposal is for a different treasury or transaction");
  if (proposalId(p) !== s.id) throw new Error("the sealed proposal does not match its id");
  return p;
}

// ---- Signed uploads. The relay cannot read a sealed proposal, so it cannot check the signatures in it. Instead,
// each upload carries the member's ML-DSA-87 signature over what is uploaded: the proposal id, a hash of the
// envelope, the round and a hash of the signature itself. The relay checks it against the member's key on chain,
// so a non-member cannot add anything, and a member's upload cannot be reused for different bytes.
export function uploadAuthBytes(id: string, envelope: string, kind: "pq" | "classical", slot: number, signature: Uint8Array): Uint8Array {
  const h = (b: Uint8Array) => toHex(sha256(b));
  return new TextEncoder().encode(`argus-relay-upload-v1|${id}|${h(new TextEncoder().encode(envelope))}|${kind}|${slot}|${h(signature)}`);
}
export function signUpload(s: SealedProposal, kind: "pq" | "classical", slot: number, signature: Uint8Array, pqSecretKey: Uint8Array): Uint8Array {
  return pqcSign(pqSecretKey, uploadAuthBytes(s.id, s.envelope, kind, slot, signature));
}
export function verifyUpload(s: SealedProposal, kind: "pq" | "classical", slot: number, signature: Uint8Array, auth: Uint8Array, memberPqKey: Uint8Array): boolean {
  try {
    return pqcVerify(memberPqKey, uploadAuthBytes(s.id, s.envelope, kind, slot, signature), auth);
  } catch {
    return false;
  }
}
