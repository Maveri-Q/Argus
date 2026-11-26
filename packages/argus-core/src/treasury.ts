// Treasury identity: the classical k-of-n multisig key, its qor1 address and its EVM 0x form.
//
// The multisig account IS a classical Cosmos multisig (LegacyAminoPubKey). Its post-quantum
// member set is registered on top of it later with MsgRegisterPQCMultisig.
// Member order matters: the PQC member set must follow the classical key's member order.
// Like the Cosmos CLI default, members are sorted by address (cosmjs nosort=false).

import {
  createMultisigThresholdPubkey,
  pubkeyToAddress,
  encodeSecp256k1Pubkey,
  type MultisigThresholdPubkey,
} from "@cosmjs/amino";
import { fromBech32, toHex } from "@cosmjs/encoding";

export const BECH32_PREFIX = "qor";

export interface TreasuryKey {
  pubkey: MultisigThresholdPubkey;
  address: string; // qor1...
  evmAddress: string; // 0x... (same 20 bytes)
  threshold: number;
  /** Member qor1 addresses in the multisig's own member order. */
  memberOrder: string[];
}

/** Build the classical k-of-n multisig from members' compressed secp256k1 public keys. */
export function makeTreasuryKey(memberPubkeys: Uint8Array[], threshold: number): TreasuryKey {
  if (threshold < 1 || threshold > memberPubkeys.length) {
    throw new Error(`threshold must be 1..${memberPubkeys.length}, got ${threshold}`);
  }
  const pubkey = createMultisigThresholdPubkey(
    memberPubkeys.map((pk) => encodeSecp256k1Pubkey(pk)),
    threshold,
  );
  const address = pubkeyToAddress(pubkey, BECH32_PREFIX);
  const memberOrder = pubkey.value.pubkeys.map((pk) => pubkeyToAddress(pk, BECH32_PREFIX));
  return { pubkey, address, evmAddress: toEvmAddress(address), threshold, memberOrder };
}

/** A qor1 address as 0x hex. QoreChain maps the same 20 bytes into the EVM. */
export function toEvmAddress(bech32: string): string {
  // Explicit limit: @cosmjs/encoding's default (Infinity) is refused by @scure/base 2.x.
  const { data } = fromBech32(bech32, 90);
  if (data.length !== 20) throw new Error(`expected a 20-byte address, got ${data.length}`);
  return "0x" + toHex(data);
}
