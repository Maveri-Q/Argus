// The decoder against real testnet transactions: our decode of the raw bytes must equal the node's JSON.
// Fixtures in fixtures/chain-txs were fetched from rpc-testnet (raw bytes) and api-testnet (JSON).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { fromBase64 } from "@cosmjs/encoding";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import {
  summaryFromBytes,
  summaryFromChainJson,
  compareSummaries,
  describeIntent,
  formatCoin,
  decodeMessage,
  decodeCalldata,
} from "../src/decode.ts";
import { assessRisk, hasCritical } from "../src/risk.ts";
import { fingerprint } from "../src/fingerprint.ts";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { encodeFunctionData, parseAbi } from "viem";

const DIR = fileURLToPath(new URL("../../../fixtures/chain-txs/", import.meta.url));
const fixtures = readdirSync(DIR).map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));
const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";

describe("decoder vs the chain, on real testnet txs", () => {
  for (const fx of fixtures) {
    it(`${fx.hash.slice(0, 8)}: our decode of the raw bytes equals the node's JSON`, () => {
      const raw = TxRaw.decode(fromBase64(fx.txBase64));
      const ours = summaryFromBytes(raw.bodyBytes, raw.authInfoBytes);
      const theirs = summaryFromChainJson(fx.chainJson);
      expect(compareSummaries(ours, theirs)).toEqual([]);
      expect(ours.messages.every((m) => m.type !== "unknown")).toBe(true);
    });
  }

  it("Day-1 send reads as plain English", () => {
    const fx = fixtures.find((f) => f.hash.startsWith("4C77110C"))!;
    const raw = TxRaw.decode(fromBase64(fx.txBase64));
    const s = summaryFromBytes(raw.bodyBytes, raw.authInfoBytes);
    expect(describeIntent(s.messages[0])).toBe(
      "Send 1 QOR from qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg to qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm",
    );
    expect(assessRisk(s, TREASURY)).toEqual([]);
  });

  it("Day-2 vault call decodes the ABI call", () => {
    const fx = fixtures.find((f) => f.hash.startsWith("B3D28263"))!;
    const raw = TxRaw.decode(fromBase64(fx.txBase64));
    const s = summaryFromBytes(raw.bodyBytes, raw.authInfoBytes);
    expect(describeIntent(s.messages[0])).toBe(
      'Call setNote(set by a 2-of-3 ML-DSA-87 multisig via MsgCrossVMCall) on EVM contract 0x9b5a797e9ed298f808e32912ed77516d67b238b7',
    );
    expect(hasCritical(assessRisk(s, TREASURY))).toBe(false);
  });

  it("member-set registration is CRITICAL", () => {
    const fx = fixtures.find((f) => f.hash.startsWith("B49F49E8"))!;
    const raw = TxRaw.decode(fromBase64(fx.txBase64));
    const s = summaryFromBytes(raw.bodyBytes, raw.authInfoBytes);
    expect(s.messages[0].type).toBe("pqc.registerMultisig");
    expect(assessRisk(s, TREASURY).map((f) => f.level)).toContain("CRITICAL");
  });

  it("compareSummaries catches a changed recipient (the Bybit/WazirX trick)", () => {
    const fx = fixtures.find((f) => f.hash.startsWith("4C77110C"))!;
    const raw = TxRaw.decode(fromBase64(fx.txBase64));
    const ours = summaryFromBytes(raw.bodyBytes, raw.authInfoBytes);
    const lying = structuredClone(fx.chainJson);
    lying.body.messages[0].to_address = "qor1attacker";
    expect(compareSummaries(ours, summaryFromChainJson(lying))).toEqual([
      'messages.0.to: "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm" vs "qor1attacker"',
    ]);
    const extra = structuredClone(fx.chainJson);
    extra.body.messages.push(extra.body.messages[0]);
    expect(compareSummaries(ours, summaryFromChainJson(extra)).length).toBeGreaterThan(0);
  });
});

describe("decoder edge cases", () => {
  it("unknown message types are reported, never guessed, and are CRITICAL", () => {
    const i = decodeMessage("/evil.v1.MsgDrain", new Uint8Array([1, 2, 3]));
    expect(i).toEqual({ type: "unknown", typeUrl: "/evil.v1.MsgDrain" });
    const s = { messages: [i], memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "0", payer: "", granter: "" }, extensionOptions: [], nonCriticalExtensionOptions: [] };
    expect(hasCritical(assessRisk(s, TREASURY))).toBe(true);
  });

  it("a send from another account is CRITICAL", () => {
    const v = MsgSend.encode({ fromAddress: "qor1someoneelse", toAddress: TREASURY, amount: [{ denom: "uqor", amount: "5" }] }).finish();
    const s = { messages: [decodeMessage("/cosmos.bank.v1beta1.MsgSend", v)], memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "0", payer: "", granter: "" }, extensionOptions: [], nonCriticalExtensionOptions: [] };
    expect(hasCritical(assessRisk(s, TREASURY))).toBe(true);
  });

  it("formatCoin is exact", () => {
    expect(formatCoin({ denom: "uqor", amount: "1000000" })).toBe("1 QOR");
    expect(formatCoin({ denom: "uqor", amount: "1500001" })).toBe("1.500001 QOR");
    expect(formatCoin({ denom: "uqor", amount: "5" })).toBe("0.000005 QOR");
    expect(formatCoin({ denom: "uqor", amount: "0" })).toBe("0 QOR");
    expect(formatCoin({ denom: "uqor", amount: "123456789012345678901234567" })).toBe("123456789012345678901.234567 QOR");
    expect(formatCoin({ denom: "ufoo", amount: "7" })).toBe("7 ufoo");
  });

  it("dangerous EVM admin calls are CRITICAL; unreadable calldata too; unlimited approval HIGH", () => {
    const abi = parseAbi(["function renounceOwnership()", "function upgradeTo(address)", "function approve(address,uint256)"]);
    const mk = (data: string) => ({
      messages: [{ type: "crossvm.call" as const, sender: TREASURY, targetVm: "evm", targetContract: "0x00000000000000000000000000000000000000ab", payloadHex: data.slice(2), funds: [], async: false, asyncGasLimit: "0", asyncMaxFactor: "0", call: decodeCalldata(data.slice(2)) }],
      memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "0", payer: "", granter: "" }, extensionOptions: [], nonCriticalExtensionOptions: [],
    });
    expect(hasCritical(assessRisk(mk(encodeFunctionData({ abi, functionName: "renounceOwnership" })), TREASURY))).toBe(true);
    expect(hasCritical(assessRisk(mk(encodeFunctionData({ abi, functionName: "upgradeTo", args: ["0x0000000000000000000000000000000000000001"] })), TREASURY))).toBe(true);
    const max = (1n << 256n) - 1n;
    const unlimited = assessRisk(mk(encodeFunctionData({ abi, functionName: "approve", args: ["0x0000000000000000000000000000000000000001", max] })), TREASURY);
    expect(unlimited.find((f) => f.title === "Unlimited approval")?.level).toBe("HIGH"); // HIGH since the false-alarm check
    expect(hasCritical(assessRisk(mk(encodeFunctionData({ abi, functionName: "approve", args: ["0x0000000000000000000000000000000000000001", 5n] })), TREASURY))).toBe(false);
    expect(hasCritical(assessRisk(mk("0xdeadbeef00"), TREASURY))).toBe(true);
  });
});

describe("fingerprint", () => {
  it("is 4 BIP-39 words from the first 44 bits of SHA-256", () => {
    // SHA-256("abc") = ba7816bf8f01cfea...  first 44 bits = 0xba7816bf8f0 >> 0
    // 0xba7816bf8f0 = 1011 1010 0111 1000 0001 0110 1011 1111 1000 1111 0000
    //   in 11-bit groups: 10111010011 11000000101 10101111111 00011110000
    const fp = fingerprint(new TextEncoder().encode("abc"));
    expect(fp.hashHex.startsWith("ba7816bf8f01")).toBe(true);
    expect(fp.words).toEqual([wordlist[0b10111010011], wordlist[0b11000000101], wordlist[0b10101111111], wordlist[0b00011110000]]);
    expect(fp.shortHex).toBe("ba7816bf8f01");
  });
  it("one changed byte gives different words", () => {
    const a = fingerprint(new Uint8Array([1, 2, 3]));
    const b = fingerprint(new Uint8Array([1, 2, 4]));
    expect(a.words).not.toEqual(b.words);
  });
});
