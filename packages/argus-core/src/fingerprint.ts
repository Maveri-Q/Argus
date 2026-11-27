// The 4-word fingerprint every signer compares out loud (or on a call) before signing.
// SHA-256 of the exact MultisigSignBytes -> the first 44 bits -> 4 words of the BIP-39 English list
// (11 bits each). Every member signs the same bytes, so every phone must show the same 4 words.
import { sha256 } from "@noble/hashes/sha2.js";
import { toHex } from "@cosmjs/encoding";
import { wordlist } from "@scure/bip39/wordlists/english.js";

export interface Fingerprint {
  words: [string, string, string, string];
  shortHex: string; // first 6 bytes of the hash, hex, for people who prefer digits
  hashHex: string; // full SHA-256, hex
}

export function fingerprint(signBytes: Uint8Array): Fingerprint {
  const h = sha256(signBytes);
  // first 44 bits as a number (fits easily in a JS number)
  let bits = 0;
  for (let i = 0; i < 6; i++) bits = bits * 256 + h[i]; // 48 bits
  bits = Math.floor(bits / 16); // keep the top 44
  const words: string[] = [];
  for (let i = 3; i >= 0; i--) words.push(wordlist[Math.floor(bits / 2 ** (11 * i)) % 2048]);
  return { words: words as Fingerprint["words"], shortHex: toHex(h.slice(0, 6)), hashHex: toHex(h) };
}
