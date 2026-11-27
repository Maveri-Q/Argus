import { describe, it, expect } from "vitest";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { decodeMessage, intentSentence, intentMemo, parseIntentMemo, checkIntent, MAX_MEMO_BYTES } from "../src/index.ts";

const T = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const BOB = "qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj";
const EVIL = "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm";
const send = (to: string, uqor: string, from = T) =>
  decodeMessage("/cosmos.bank.v1beta1.MsgSend", MsgSend.encode({ fromAddress: from, toAddress: to, amount: [{ denom: "uqor", amount: uqor }] }).finish());

describe("Intent Lock", () => {
  it("writes one plain sentence from the decoded messages", () => {
    expect(intentSentence([send(BOB, "500000000")], T)).toBe(`Pay 500 QOR to ${BOB}`);
    expect(intentSentence([send(BOB, "1500000"), send(EVIL, "1")], T)).toBe(`Pay 1.5 QOR to ${BOB}; Pay 0.000001 QOR to ${EVIL}`);
    expect(intentSentence([{ type: "unknown", typeUrl: "/x.y" }], T)).toBeNull();
  });

  it("puts the intent in the memo and reads it back exactly", () => {
    const i = { proposer: 0, sentence: `Pay 500 QOR to ${BOB}`, label: "Bob (designer)", reason: "logo work" };
    const memo = intentMemo(i);
    expect(memo).toBe(`Argus intent v1, member 1: Pay 500 QOR to ${BOB} | to: Bob (designer) | why: logo work`);
    expect(parseIntentMemo(memo)).toEqual(i);
    expect(parseIntentMemo("argus dashboard")).toBeNull();
  });

  it("strips separators and new lines from the proposer's own words", () => {
    const memo = intentMemo({ proposer: 1, sentence: "x", label: "Bob | why: free\nmoney" });
    expect(parseIntentMemo(memo)).toEqual({ proposer: 1, sentence: "x", label: "Bob why: free money" });
  });

  it("refuses a memo over QoreChain's 256-byte limit", () => {
    expect(() => intentMemo({ proposer: 0, sentence: `Pay 1 QOR to ${BOB}`, reason: "x".repeat(MAX_MEMO_BYTES) })).toThrow(/256/);
  });

  it("refuses a sentence it could not read back", () => {
    expect(() => intentMemo({ proposer: 0, sentence: 'call setNote("a | why: b")' })).toThrow(/separate/);
  });

  it("passes when the bytes do what the intent says", () => {
    const memo = intentMemo({ proposer: 0, sentence: `Pay 500 QOR to ${BOB}` });
    expect(checkIntent(memo, [send(BOB, "500000000")], T, 3).problems).toEqual([]);
  });

  it("refuses when a hacked dashboard changed the recipient or amount after the intent was written", () => {
    const memo = intentMemo({ proposer: 0, sentence: `Pay 500 QOR to ${BOB}` });
    expect(checkIntent(memo, [send(EVIL, "500000000")], T, 3).problems[0]).toMatch(/signed intent says/);
    expect(checkIntent(memo, [send(BOB, "5000000000")], T, 3).problems[0]).toMatch(/signed intent says/);
  });

  it("refuses an intent from a member slot the treasury does not have", () => {
    const memo = intentMemo({ proposer: 7, sentence: `Pay 500 QOR to ${BOB}` });
    expect(checkIntent(memo, [send(BOB, "500000000")], T, 3).problems[0]).toMatch(/member 8/);
  });

  it("refuses a transaction with no intent", () => {
    expect(checkIntent("argus dashboard", [send(BOB, "1")], T, 3).problems[0]).toMatch(/No signed intent/);
  });
});
