// One key, one signer. The QoreChain team confirmed (30 Nov 2026) that two members with the same post-quantum key
// can't both count. These tests show Argus refuses in that case, on the phone (round 1) and on the final body
// (round 2), instead of saying "ready" and letting the chain refuse it later.
import { describe, it, expect, beforeAll } from "vitest";
import { toBase64 } from "@cosmjs/encoding";
import { generatePqcKeypair } from "@qorechain/sdk";
import { sharedMemberKeys } from "../src/multisig.ts";
import { buildProposal, proposalId, signRound1, finalBodyBytes, checkFinalBody, type Proposal } from "../src/proposal.ts";
import { reviewProposal, type RelayRecord } from "../src/signer.ts";
import { intentMemo, intentSentence } from "../src/intent.ts";
import { decodeMessage } from "../src/decode.ts";
import { makeTreasury, honestChain, evilRelay, sendMsg, CHAIN_ID, ACCOUNT_NUMBER, SEQUENCE } from "./review/fixture.ts";

const BOB = "qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj";
const k = (...b: number[]) => new Uint8Array(b);

describe("sharedMemberKeys", () => {
  it("finds nothing when every key differs", () => {
    expect(sharedMemberKeys([k(1), k(2), k(3)])).toEqual([]);
  });
  it("pairs each repeat with the first member that has the key", () => {
    expect(sharedMemberKeys([k(1), k(2), k(1), k(1)])).toEqual([[0, 2], [0, 3]]);
  });
  it("skips members with no usable key", () => {
    expect(sharedMemberKeys([new Uint8Array(), k(5), new Uint8Array()])).toEqual([]);
  });
});

let T: Awaited<ReturnType<typeof makeTreasury>>;
beforeAll(async () => {
  T = await makeTreasury();
  // Member 2 (index 1) was registered with member 1's post-quantum key. Member 3 (index 2) is this phone.
  T.members[1] = { ...T.members[1], pqPublicKey: T.members[0].pqPublicKey, pqSecretKey: T.members[0].pqSecretKey };
});

function payment(): Proposal {
  const msg = sendMsg(T.treasury, BOB, [{ denom: "uqor", amount: "1000000" }]);
  const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], T.treasury)!;
  return buildProposal({
    chainId: CHAIN_ID, treasury: T.treasury, multisig: T.multisig, accountNumber: ACCOUNT_NUMBER, sequence: SEQUENCE,
    messages: [msg], memo: intentMemo({ proposer: 0, sentence }), gas: 200_000n, classicalSigners: [0, 1],
  });
}
const record = (p: Proposal, pq: Record<string, string>): RelayRecord => ({ id: proposalId(p), proposal: p, createdAt: "", pq, classical: {} });

describe("one key, one signer", () => {
  it("the phone refuses when two members who signed share one key", async () => {
    const p = payment();
    const s = toBase64(signRound1(p, T.members[0].pqSecretKey));
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": s, "1": s }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.ok).toBe(false);
    expect(r.refusals.some((x) => /Members 1 and 2 have the same post-quantum key/.test(x))).toBe(true);
  });

  it("the phone still passes when only one of the two has signed", async () => {
    const p = payment();
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": toBase64(signRound1(p, T.members[0].pqSecretKey)) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.refusals).toEqual([]);
  });

  it("round 2 refuses a final body whose 2 signatures come from one key", () => {
    const p = payment();
    const s = signRound1(p, T.members[0].pqSecretKey);
    const body = finalBodyBytes(p, 3, new Map([[0, s], [1, s]]));
    const keys = T.members.map((m) => m.pqPublicKey);
    const out = checkFinalBody(p, body, keys, 2);
    expect(out).toContain("members 0 and 1 share one post-quantum key, so the chain counts them once");
    expect(out).toContain("only 1 different post-quantum signers, 2 needed");
  });

  it("round 2 passes 2 signatures from 2 different keys", () => {
    const p = payment();
    const body = finalBodyBytes(p, 3, new Map([[0, signRound1(p, T.members[0].pqSecretKey)], [2, signRound1(p, T.members[2].pqSecretKey)]]));
    expect(checkFinalBody(p, body, T.members.map((m) => m.pqPublicKey), 2)).toEqual([]);
  });
});
