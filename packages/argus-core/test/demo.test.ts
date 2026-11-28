// Judge Mode bots: the rules on top of a phone's review, and the tampered proposal "Try the attack" serves.
// Real keys (fresh ML-DSA-87 and secp256k1 from recovery phrases), real proposal bytes. No network.
import { describe, it, expect, beforeAll } from "vitest";
import { fromBase64 } from "@cosmjs/encoding";
import { generateMnemonic } from "@qorechain/sdk";
import {
  memberFromMnemonic, demoTreasuryKey, botVerdict, demoTamper, caughtBy, DEMO_ATTACKER, DEMO_LIMITS, DEMO_TAMPERS,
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

describe("Be the hacker: each tamper and the checks that catch it", () => {
  const setup = (change: (typeof DEMO_TAMPERS)[number]["id"]) => {
    const t = demoTreasuryKey(bots, judge.classicalPublicKey);
    const humanSlot = t.memberOrder.indexOf(judge.address);
    const a = demoTamper({ chainId: CHAIN, treasury: t.address, t, accountNumber: 7n, sequence: 1n, proposer: bots[0], honestTo: funder.address, humanSlot, change });
    const s = summaryFromBytes(fromBase64(a.served.bodyBytes), fromBase64(a.served.authInfoBytes));
    const intentOk = checkIntent(s.memo, s.messages, t.address, 3).problems.length === 0;
    const sigOk = verifyRound1(a.served, bots[0].pqPublicKey, a.proposerSig);
    return { a, s, intentOk, sigOk };
  };
  it("the bot really signed the honest bytes", () => {
    const { a } = setup("recipient");
    expect(verifyRound1(a.honest, bots[0].pqPublicKey, a.proposerSig)).toBe(true);
  });
  it("change nothing: Intent Lock and Cross-Check both pass (the control)", () => {
    const { a, intentOk, sigOk } = setup("none");
    expect(proposalId(a.served)).toBe(proposalId(a.honest));
    expect(intentOk && sigOk).toBe(true);
  });
  it("swap the recipient: caught by Intent Lock and Cross-Check", () => {
    const { s, intentOk, sigOk } = setup("recipient");
    expect((s.messages[0] as any).to).toBe(DEMO_ATTACKER);
    expect(intentOk).toBe(false);
    expect(sigOk).toBe(false);
  });
  it("raise the amount: caught by Intent Lock and Cross-Check", () => {
    const { s, intentOk, sigOk } = setup("amount");
    expect((s.messages[0] as any).amount[0].amount).toBe("5000000");
    expect(intentOk).toBe(false);
    expect(sigOk).toBe(false);
  });
  it("swap the recipient and rewrite the intent: Intent Lock is fooled, Cross-Check still catches it", () => {
    const { s, intentOk, sigOk } = setup("recipient+intent");
    expect((s.messages[0] as any).to).toBe(DEMO_ATTACKER);
    expect(intentOk).toBe(true);
    expect(sigOk).toBe(false);
  });
  it("caughtBy names the checks from a review, and not Intent Lock for a waiting-for-proposer note", () => {
    expect(caughtBy({ refusals: ['The signed intent says "a", but the transaction does this: "b".'], crossCheck: [{ slot: 1, ok: false }], chainAgrees: true })).toEqual(["Intent Lock", "Cross-Check"]);
    expect(caughtBy({ refusals: ["Member 2 proposed this and has not confirmed it on their phone yet. Their signature on the intent comes first."], crossCheck: [{ slot: 1, ok: false }], chainAgrees: true })).toEqual(["Cross-Check"]);
  });
});
