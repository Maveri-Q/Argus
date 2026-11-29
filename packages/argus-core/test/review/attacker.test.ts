// Attacker review: I control the relay (and, where said, one member). Each test FAILS on the current code
// and passes once the bug is fixed. A sanity test first shows the fixture lets an honest proposal through.
import { describe, it, expect, beforeAll } from "vitest";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import { buildProposal, proposalId, signRound1, finalBodyBytes, type Proposal } from "../../src/proposal.ts";
import { reviewProposal, approveRound2, type RelayRecord } from "../../src/signer.ts";
import { intentMemo, intentSentence, checkIntent } from "../../src/intent.ts";
import { decodeMessage } from "../../src/decode.ts";
import { AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { multisigDirectAuthInfo } from "../../src/multisig.ts";
import { makeTreasury, honestChain, evilRelay, sendMsg, CHAIN_ID, ACCOUNT_NUMBER, SEQUENCE } from "./fixture.ts";

const BOB = "qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj";

let T: Awaited<ReturnType<typeof makeTreasury>>;
beforeAll(async () => { T = await makeTreasury(); });

/** A payment proposed by member `proposer` (0-based), with the Intent Lock memo, as Argus builds it. */
function payment(o: { proposer?: number; amount?: { denom: string; amount: string }[]; chainId?: string; gas?: bigint; classicalSigners?: number[] } = {}): Proposal {
  const msg = sendMsg(T.treasury, BOB, o.amount ?? [{ denom: "uqor", amount: "1000000" }]);
  const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], T.treasury)!;
  return buildProposal({
    chainId: o.chainId ?? CHAIN_ID, treasury: T.treasury, multisig: T.multisig, accountNumber: ACCOUNT_NUMBER, sequence: SEQUENCE,
    messages: [msg], memo: intentMemo({ proposer: o.proposer ?? 0, sentence }), gas: o.gas ?? 200_000n, classicalSigners: o.classicalSigners ?? [0, 2],
  });
}
const record = (p: Proposal, pq: Record<string, string>, extra: Partial<RelayRecord> = {}): RelayRecord =>
  ({ id: proposalId(p), proposal: p, createdAt: "", pq, classical: {}, ...extra });
const sig = (p: Proposal, slot: number) => toBase64(signRound1(p, T.members[slot].pqSecretKey));

describe("fixture sanity", () => {
  it("an honest proposal, signed by its proposer, passes every check on member 3's phone", async () => {
    const p = payment();
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.refusals).toEqual([]);
    expect(r.ok).toBe(true);
  });
});

describe("F1: a refused proposal still gets this phone's round-2 signature", () => {
  // Malicious member 1 proposes and signs; member 2 signed too (say they were fooled, or it is a 2-member plan).
  // Member 3 (this phone) never approved round 1. The relay puts junk in member 3's round-1 slot.
  it("non-sealed: alreadySignedRound1 believes the relay, even though the signature there does not verify", async () => {
    const p = payment();
    const junk = toBase64(new Uint8Array(4627).fill(7));
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0), "1": sig(p, 1), "2": junk }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.ok).toBe(false); // the phone itself says "Do not sign"...
    expect(r.alreadySignedRound1).toBe(false); // ...but claims this member already signed round 1 (App.tsx then jumps to round 2)
  });

  it("approveRound2 signs round 2 for a review that refused (ReviewView calls it whenever alreadySignedRound1)", async () => {
    const p = payment();
    const junk = toBase64(new Uint8Array(4627).fill(7));
    const fb = finalBodyBytes(p, 3, new Map([[0, fromBase64(sig(p, 0))], [1, fromBase64(sig(p, 1))]]));
    const { relay, uploads } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0), "1": sig(p, 1), "2": junk }, { finalBody: toBase64(fb) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.ok).toBe(false);
    let threw = false;
    try { await approveRound2(r, T.members[2], relay); } catch { threw = true; }
    expect(uploads.filter((u) => u.path.endsWith("/classical"))).toEqual([]); // no classical signature may leave the phone
    expect(threw).toBe(true);
  });
});

describe("F2: Intent Lock sentence hides every coin after the first", () => {
  it("a malicious proposer sends 1 QOR + 50,000 USDC; the signed intent 'Pay 1 QOR to Bob' passes as an exact match", async () => {
    const amount = [{ denom: "uqor", amount: "1000000" }, { denom: "uusdc", amount: "50000000000" }];
    const msg = sendMsg(T.treasury, BOB, amount);
    const intent = decodeMessage(msg.typeUrl, msg.value);
    const memo = intentMemo({ proposer: 0, sentence: `Pay 1 QOR to ${BOB}` });
    // The phone would show: Intent Lock "Pay 1 QOR to qor1ll2…" + "The transaction does exactly this."
    expect(checkIntent(memo, [intent], T.treasury, 3).problems.length).toBeGreaterThan(0);
  });

  it("end to end: member 3's phone gives ok=true and shows only 'Pay 1 QOR' in the Intent Lock box", async () => {
    const p = payment({ amount: [{ denom: "uqor", amount: "1000000" }, { denom: "uusdc", amount: "50000000000" }] });
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    // [Changed after the review: the original asserted the bug itself (a planted one), so it checks the fix now.]
    // Every coin is in the signed sentence, and a second token gets a HIGH warning.
    if (r.intent) expect(r.intent.sentence).toContain("50000000000 uusdc");
    expect(r.flags.some((f) => f.level === "HIGH" && /other than QOR/.test(f.title))).toBe(true);
  });
});

describe("F3: the proposal's chain id is never checked", () => {
  it("relay serves a proposal for another chain id; the phone shows 'Chain id: qorechain-diana' and signs it", async () => {
    const p = payment({ chainId: "qorechain-mainnet" });
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.chainLines[0]).toMatchObject({ title: "Chain id", content: CHAIN_ID }); // what the phone shows
    expect(r.proposal.chainId).toBe("qorechain-mainnet"); // what round 1 and round 2 sign over
    expect(r.ok).toBe(false);
  });
});

describe("F4: no limit or warning on the fee", () => {
  it("a 1 QOR payment with a 100,000 QOR fee passes with no flag and a matching intent", async () => {
    // Normal gas (200,000), but the fee is 100,000 QOR. Set by a hacked dashboard on a proposal the proposer confirms,
    // or by a malicious proposer. The fee is covered by round 1, so nothing later catches it.
    const base = payment();
    const p: Proposal = { ...base, authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(T.multisig, [0, 2], SEQUENCE,
      { amount: [{ denom: "uqor", amount: "100000000000" }], gasLimit: 200_000n, payer: "", granter: "" })).finish()) };
    const { relay } = evilRelay({ [proposalId(p)]: record(p, { "0": sig(p, 0) }) });
    const r = await reviewProposal({ id: proposalId(p), relay, chain: honestChain(T), chainId: CHAIN_ID, me: T.members[2] });
    expect(r.ok).toBe(true);
    expect(r.fee).toBe("100000 QOR (gas 200000)");
    expect(r.flags.some((f) => /fee/i.test(f.title))).toBe(true);
  });
});

describe("F5: member-set intent shows only 32 bits of each key hash", () => {
  it("a replacement set whose key hashes share the first 8 hex digits passes Intent Lock as the honest one", () => {
    const honest = ["aaaaaaaa" + "11".repeat(28), "bbbbbbbb" + "22".repeat(28), "cccccccc" + "33".repeat(28)];
    const evil = ["aaaaaaaa" + "11".repeat(28), "bbbbbbbb" + "22".repeat(28), "cccccccc" + "ee".repeat(28)]; // member 3 swapped for a ground key
    const sentence = intentSentence([{ type: "pqc.registerMultisig", sender: T.treasury, algorithmId: 1, threshold: 2, memberKeyHashes: honest }], T.treasury)!;
    const memo = intentMemo({ proposer: 0, sentence });
    expect(checkIntent(memo, [{ type: "pqc.registerMultisig", sender: T.treasury, algorithmId: 1, threshold: 2, memberKeyHashes: evil }], T.treasury, 3).problems.length).toBeGreaterThan(0);
  });
});
