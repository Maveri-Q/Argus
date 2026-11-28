// Judge Mode bots: the rules on top of a phone's review, and the tampered proposal "Try the attack" serves.
// Real keys (fresh ML-DSA-87 and secp256k1 from recovery phrases), real proposal bytes. No network.
import { describe, it, expect, beforeAll } from "vitest";
import { fromBase64 } from "@cosmjs/encoding";
import { generateMnemonic } from "@qorechain/sdk";
import {
  memberFromMnemonic, demoTreasuryKey, botVerdict, tamperedDemoProposal, DEMO_ATTACKER, DEMO_LIMITS,
  summaryFromBytes, checkIntent, verifyRound1, proposalId, type MemberKeys, type Review,
} from "../src/index.ts";

const CHAIN = "qorechain-diana";
let bots: [MemberKeys, MemberKeys], judge: MemberKeys, funder: MemberKeys;

beforeAll(async () => {
  const [a, b, j, f] = await Promise.all([0, 1, 2, 3].map(() => memberFromMnemonic(generateMnemonic(256))));
  bots = [a, b];
  judge = j;
  funder = f;
});

const send = (from: string, to: string, uqor: string) => ({ type: "bank.send" as const, from, to, amount: [{ denom: "uqor", amount: uqor }] });
function review(over: Partial<Review> & { treasury: string; humanSlot: number }): Review {
  return {
    ok: true, refusals: [], critical: false, flags: [], crossCheck: [{ slot: over.humanSlot, ok: true }],
    intent: { proposer: over.humanSlot, sentence: "Pay 0.01 QOR to x" },
    summary: { messages: [send(over.treasury, funder.address, "10000")], memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "0", payer: "", granter: "" }, extensionOptions: [] } as any,
    proposal: { treasury: over.treasury } as any,
    ...over,
  } as Review;
}

describe("demo treasury", () => {
  it("is a 2-of-3 of the two bots and the judge, the same address whatever order the bots are given", () => {
    const t = demoTreasuryKey(bots, judge.classicalPublicKey);
    expect(t.threshold).toBe(2);
    expect([...t.memberOrder].sort()).toEqual([bots[0].address, bots[1].address, judge.address].sort());
    expect(demoTreasuryKey([bots[1], bots[0]], judge.classicalPublicKey).address).toBe(t.address);
  });
});

describe("botVerdict", () => {
  const T = "qor1treasury";
  it("signs a small payment the human proposed, when the phone's review passed", () => {
    const v = botVerdict(review({ treasury: T, humanSlot: 0 }), 0);
    expect(v.sign).toBe(true);
  });
  it("never signs when the phone's own review refused", () => {
    const v = botVerdict(review({ treasury: T, humanSlot: 0, ok: false, refusals: ["The signed intent says one thing"] }), 0);
    expect(v.sign).toBe(false);
    expect(v.reasons).toContain("The signed intent says one thing");
  });
  it("refuses more than the demo limit", () => {
    const over = String(DEMO_LIMITS.maxPaymentUqor + 1n);
    const r = review({ treasury: T, humanSlot: 0 });
    r.summary.messages = [send(T, funder.address, over)];
    expect(botVerdict(r, 0).sign).toBe(false);
  });
  it("refuses anything but one plain QOR payment from the treasury", () => {
    const two = review({ treasury: T, humanSlot: 0 });
    two.summary.messages = [send(T, funder.address, "1"), send(T, funder.address, "1")];
    expect(botVerdict(two, 0).sign).toBe(false);
    const other = review({ treasury: T, humanSlot: 0 });
    other.summary.messages = [{ type: "unknown", typeUrl: "/x.y" }];
    expect(botVerdict(other, 0).sign).toBe(false);
    const coin = review({ treasury: T, humanSlot: 0 });
    coin.summary.messages = [{ ...send(T, funder.address, "1"), amount: [{ denom: "uatom", amount: "1" }] }];
    expect(botVerdict(coin, 0).sign).toBe(false);
  });
  it("refuses CRITICAL and HIGH warnings, even if the review passed", () => {
    expect(botVerdict(review({ treasury: T, humanSlot: 0, critical: true }), 0).sign).toBe(false);
    expect(botVerdict(review({ treasury: T, humanSlot: 0, flags: [{ level: "HIGH", title: "x", why: "y" } as any] }), 0).sign).toBe(false);
  });
  it("refuses a proposal another bot made, so bots can never move funds without the human", () => {
    const v = botVerdict(review({ treasury: T, humanSlot: 0, intent: { proposer: 1, sentence: "Pay" } }), 0);
    expect(v.sign).toBe(false);
    expect(v.reasons.join(" ")).toMatch(/human member/);
  });
});

describe("Try the attack: the tampered proposal", () => {
  it("keeps the honest intent and the bot's signature over the honest bytes, with the recipient swapped", () => {
    const t = demoTreasuryKey(bots, judge.classicalPublicKey);
    const humanSlot = t.memberOrder.indexOf(judge.address);
    const a = tamperedDemoProposal({ chainId: CHAIN, treasury: t.address, t, accountNumber: 7n, sequence: 1n, proposer: bots[0], honestTo: funder.address, humanSlot });
    expect(proposalId(a.tampered)).not.toBe(proposalId(a.honest));
    // the bot really signed the honest bytes, and that signature does not fit the tampered ones (Cross-Check)
    expect(verifyRound1(a.honest, bots[0].pqPublicKey, a.proposerSig)).toBe(true);
    expect(verifyRound1(a.tampered, bots[0].pqPublicKey, a.proposerSig)).toBe(false);
    // the intent still names the funder, the bytes pay the attacker (Intent Lock)
    const s = summaryFromBytes(fromBase64(a.tampered.bodyBytes), fromBase64(a.tampered.authInfoBytes));
    expect((s.messages[0] as any).to).toBe(DEMO_ATTACKER);
    const ic = checkIntent(s.memo, s.messages, t.address, 3);
    expect(ic.problems.length).toBeGreaterThan(0);
    // and the honest one is clean
    const h = summaryFromBytes(fromBase64(a.honest.bodyBytes), fromBase64(a.honest.authInfoBytes));
    expect(checkIntent(h.memo, h.messages, t.address, 3).problems).toEqual([]);
  });
});
