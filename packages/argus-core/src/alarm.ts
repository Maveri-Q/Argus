// Team Tamper Alarm. When a member's phone refuses a payment because it was changed, the phone signs a short
// alarm report with its ML-DSA-87 key and sends it to the relay. Every other member's phone and the dashboard
// show it, after checking the signature themselves against that member's key on chain.
//
// What this proves, and what it does not:
// - A hacked relay cannot forge an alarm: it would need a member's post-quantum secret key.
// - A hacked relay can hide an alarm (not serve it). Each phone still runs its own checks, so hiding an alarm
//   never makes a phone sign a changed payment. The alarm is an early warning, not the defence.
// - An alarm says "member N's phone refused this, for these reasons". It is that member's word, signed.
import { pqcSign, pqcVerify } from "@qorechain/sdk";
import { sha256 } from "@noble/hashes/sha2.js";
import { toHex, toBase64, fromBase64 } from "@cosmjs/encoding";

export interface Alarm {
  v: 1;
  chainId: string;
  treasury: string;
  proposalId: string;
  slot: number; // the reporting member's position in the treasury
  reporter: string; // the reporting member's address
  reasons: string[]; // what the phone found, in plain words
  createdAt: string; // ISO time on the reporting phone
  signature: string; // base64 ML-DSA-87 signature over alarmBytes()
}

export const ALARM_LIMITS = { reasons: 8, reasonChars: 300 };

/** The exact bytes a member signs. The reasons are hashed so the line stays short and unambiguous. */
export function alarmBytes(a: Omit<Alarm, "signature">): Uint8Array {
  const reasons = toHex(sha256(new TextEncoder().encode(JSON.stringify(a.reasons))));
  return new TextEncoder().encode(
    `argus-alarm-v1|${a.chainId}|${a.treasury}|${a.proposalId}|${a.slot}|${a.reporter}|${a.createdAt}|${reasons}`,
  );
}

export function signAlarm(a: Omit<Alarm, "v" | "signature" | "createdAt"> & { createdAt?: string }, pqSecretKey: Uint8Array): Alarm {
  const base = {
    v: 1 as const,
    ...a,
    reasons: a.reasons.slice(0, ALARM_LIMITS.reasons).map((r) => r.slice(0, ALARM_LIMITS.reasonChars)),
    createdAt: a.createdAt ?? new Date().toISOString(),
  };
  return { ...base, signature: toBase64(pqcSign(pqSecretKey, alarmBytes(base))) };
}

/** True only if the alarm is well formed and signed by `memberPqKey`. Never throws. */
export function verifyAlarm(a: Alarm, memberPqKey: Uint8Array | undefined): boolean {
  try {
    if (!memberPqKey || a.v !== 1 || !Array.isArray(a.reasons)) return false;
    if (a.reasons.length > ALARM_LIMITS.reasons || a.reasons.some((r) => typeof r !== "string" || r.length > ALARM_LIMITS.reasonChars)) return false;
    const { signature, ...rest } = a;
    return pqcVerify(memberPqKey, alarmBytes(rest), fromBase64(signature));
  } catch {
    return false;
  }
}

/**
 * Which of a phone's refusals mean "this payment was changed". Only these raise an alarm. Ordinary refusals
 * (an old proposal whose transaction number has passed, a phone that is not a member) do not.
 */
export function tamperReasons(refusals: string[]): string[] {
  const tamper = /Someone changed them|signature does not match these bytes|chain reads this transaction differently|signed intent says|intent claims to come from|have the same post-quantum key/;
  return refusals.filter((r) => tamper.test(r));
}
