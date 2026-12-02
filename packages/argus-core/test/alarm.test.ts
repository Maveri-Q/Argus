// Team Tamper Alarm: only the member whose key is on chain can sign an alarm, and any change to it breaks the
// signature. Throwaway keys, made fresh for each run.
import { describe, it, expect } from "vitest";
import { generatePqcKeypair } from "@qorechain/sdk";
import { signAlarm, verifyAlarm, tamperReasons, ALARM_LIMITS } from "../src/alarm.ts";

const member = generatePqcKeypair(), other = generatePqcKeypair();
const base = {
  chainId: "qorechain-diana", treasury: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", proposalId: "ab".repeat(32),
  slot: 1, reporter: "qor1363lkyqztapj4ncf8wp8cp9vn3s5eflwgyxtuy",
  reasons: ["Member 2's signature does not match these bytes."], createdAt: "2026-12-02T10:00:00.000Z",
};

describe("tamper alarm", () => {
  const a = signAlarm(base, member.secretKey);
  it("verifies against the reporter's key", () => expect(verifyAlarm(a, member.publicKey)).toBe(true));
  it("does not verify against another member's key", () => expect(verifyAlarm(a, other.publicKey)).toBe(false));
  it("no key, no alarm", () => expect(verifyAlarm(a, undefined)).toBe(false));
  it("any change breaks it: proposal, slot, treasury, reasons, time", () => {
    for (const change of [{ proposalId: "cd".repeat(32) }, { slot: 2 }, { treasury: "qor1x" }, { reasons: ["all fine"] }, { createdAt: "2026-12-03T00:00:00.000Z" }, { chainId: "other" }])
      expect(verifyAlarm({ ...a, ...change }, member.publicKey)).toBe(false);
  });
  it("a garbage signature is false, not a crash", () => expect(verifyAlarm({ ...a, signature: "!!" }, member.publicKey)).toBe(false));
  it("caps the reasons", () => {
    const big = signAlarm({ ...base, reasons: Array(20).fill("x".repeat(1000)) }, member.secretKey);
    expect(big.reasons.length).toBe(ALARM_LIMITS.reasons);
    expect(big.reasons[0].length).toBe(ALARM_LIMITS.reasonChars);
    expect(verifyAlarm(big, member.publicKey)).toBe(true);
    expect(verifyAlarm({ ...big, reasons: Array(9).fill("x") }, member.publicKey)).toBe(false);
  });
  it("only tamper refusals raise an alarm", () => {
    expect(tamperReasons([
      "sequence 5 is not the treasury's next (6)",
      "You are not a member of this treasury.",
      "Member 1's signature does not match these bytes. Either the proposal was changed after they signed, or the signature is fake.",
      'The signed intent says "Send 1 QOR to qor1a", but the transaction does this: "Send 9 QOR to qor1b".',
      "The chain reads this transaction differently: amount",
    ])).toHaveLength(3);
    expect(tamperReasons(["sequence 5 is not the treasury's next (6)"])).toEqual([]);
  });
});
