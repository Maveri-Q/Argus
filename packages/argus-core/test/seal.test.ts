// Sealed proposals: only members can open; the envelope is bound to its treasury, sequence and id;
// recipient cards must match the keys on chain.
import { describe, it, expect } from "vitest";
import { generateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { generateSealKeys, recipientOf, deriveSealKeys, signRecipientCard } from "@qorechain/qoreseal";
import { addressFromPublicKey, deriveCanonicalPqKey, deriveClassicalKey } from "@qorechain/qoresign";
import { sealProposal, openSealedProposal, sealRecipients, type SealedProposal } from "../src/seal.ts";
import type { Proposal } from "../src/proposal.ts";

const CHAIN = "qorechain-diana";
const p: Proposal = {
  v: 1, chainId: CHAIN, treasury: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", accountNumber: "19997", sequence: "6",
  bodyBytes: "CgQKAgoA", authInfoBytes: "EgA=", classicalSigners: [0, 1], title: "pay the auditors",
};

describe("sealed proposals", () => {
  const a = generateSealKeys(), b = generateSealKeys(), outsider = generateSealKeys();
  const s = sealProposal(p, [recipientOf(a), recipientOf(b)]);

  it("hides the content from the relay", () => {
    expect(JSON.stringify(s)).not.toContain("auditors");
    expect(JSON.stringify(s)).not.toContain(p.bodyBytes);
  });
  it("each member opens it; an outsider cannot", () => {
    expect(openSealedProposal(s, CHAIN, a)).toEqual(p);
    expect(openSealedProposal(s, CHAIN, b)).toEqual(p);
    expect(() => openSealedProposal(s, CHAIN, outsider)).toThrow();
  });
  it("a relay cannot move the envelope to another proposal id, sequence or treasury", () => {
    const moved: SealedProposal[] = [
      { ...s, id: "0".repeat(64) },
      { ...s, sequence: "7" },
      { ...s, treasury: "qor1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnxrkp9w" },
    ];
    for (const m of moved) expect(() => openSealedProposal(m, CHAIN, a)).toThrow();
  });
  it("a changed envelope does not open", () => {
    const t = s.envelope;
    const i = Math.floor(t.length / 2);
    const bad = { ...s, envelope: t.slice(0, i) + (t[i] === "A" ? "B" : "A") + t.slice(i + 1) };
    expect(() => openSealedProposal(bad, CHAIN, a)).toThrow();
  });
});

describe("recipient cards against the chain", () => {
  const mnemonic = generateMnemonic(wordlist, 256);
  const classical = deriveClassicalKey({ mnemonic });
  const address = addressFromPublicKey(classical.publicKey, "secp256k1").bech32;
  const pq = deriveCanonicalPqKey({ mnemonic, address });
  const keys = deriveSealKeys({ mnemonic, index: 0 });
  const card = signRecipientCard({ chainId: CHAIN, address, keys, classicalKey: classical, pqKey: pq });
  const kem = { address, algorithmId: 0, algorithmName: "mlkem1024", publicKey: keys.mlkemPublicKey, registeredHeight: 1n };

  it("accepts a card that matches both keys on chain", () => {
    const r = sealRecipients(CHAIN, [{ address, pqPublicKey: pq.publicKey, kem, card }]);
    expect(r.problems).toEqual([]);
    expect(r.recipients.length).toBe(1);
  });
  it("refuses a card when the chain holds a different encryption key", () => {
    const other = { ...kem, publicKey: generateSealKeys().mlkemPublicKey };
    expect(sealRecipients(CHAIN, [{ address, pqPublicKey: pq.publicKey, kem: other, card }]).problems[0]).toMatch(/does not match the chain/);
  });
  it("refuses missing keys or cards", () => {
    const r = sealRecipients(CHAIN, [{ address, pqPublicKey: pq.publicKey, kem: null, card }, { address, pqPublicKey: pq.publicKey, kem, card: null }]);
    expect(r.problems.length).toBe(2);
  });
});
