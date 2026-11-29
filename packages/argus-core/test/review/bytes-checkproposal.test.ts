// Bytes review: what checkProposal / the proposal id do and do not bind.
import { describe, it, expect } from "vitest";
import { AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { fromBase64, toBase64 } from "@cosmjs/encoding";
import { checkProposal, proposalId, proposalFingerprint, multisigDirectAuthInfo } from "../../src/index.ts";
import { fixture } from "./bytes-helpers.ts";

describe("review: chain id", () => {
  it("checkProposal refuses a proposal whose chainId is not the chain the phone is talking to", async () => {
    const { tk, p } = await fixture({ chainId: "some-other-chain-1" });
    const problems = checkProposal(p, tk.pubkey, { chainId: "qorechain-diana", accountNumber: 7n, sequence: 3n });
    // checkProposal receives chain.chainId but never compares it to p.chainId, so the phone would sign
    // (ML-DSA-87 and secp256k1) bytes bound to "some-other-chain-1" while showing testnet data.
    expect(problems.some((s) => /chain/i.test(s))).toBe(true);
  });
});

describe("review: the proposal id / 4 words do not bind the round-2 signer set", () => {
  // Known limit, not fixed: the id is the hash of the chain's own round-1 sign bytes, which leave out the round-2
  // signer set. A relay can only stall a payment this way, never get an unapproved one signed. See docs/AUDIT.md.
  it.fails("two proposals that differ only in who must sign round 2 get different ids", async () => {
    const { tk, p } = await fixture();
    const a = AuthInfo.decode(fromBase64(p.authInfoBytes));
    const fee = a.fee!;
    const other = AuthInfo.encode(multisigDirectAuthInfo(tk.pubkey, [1, 2], 3n, fee)).finish();
    const p2 = { ...p, authInfoBytes: toBase64(other), classicalSigners: [1, 2] };
    // Both pass the phone's own consistency check against the chain ...
    expect(checkProposal(p2, tk.pubkey, { chainId: "qorechain-diana", accountNumber: 7n, sequence: 3n })).toEqual([]);
    // ... but the id (the QR) and the 4 words every signer compares are identical, so a relay can show
    // different phones different round-2 sets under one id.
    expect(proposalId(p2)).not.toBe(proposalId(p));
    expect(proposalFingerprint(p2).words).not.toEqual(proposalFingerprint(p).words);
  });
});

