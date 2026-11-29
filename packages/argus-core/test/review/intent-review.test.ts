// Security review: ways the Intent Lock sentence, the "What it does" text or the risk level can mislead a signer.
// Every test here FAILS on the reviewed code and should pass once the bug is fixed.
import { describe, it, expect } from "vitest";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { qorechainTypes } from "@qorechain/sdk";
import { encodeFunctionData, parseAbi } from "viem";
import {
  decodeMessage, intentSentence, intentMemo, checkIntent, assessRisk, summaryFromBytes, expectedScreens, compareScreens,
  MSG_SEND, MSG_CROSSVM_CALL, type Intent, type TxSummary,
} from "../../src/index.ts";

const T = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const EVIL = "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm";
const VAULT = "0x9b5a797e9ed298f808e32912ed77516d67b238b7";
const EVM_EVIL = "0x000000000000000000000000000000000000dead";
// A real IBC denom on qorechain-diana (bank supply, read 29 Nov 2026). The live node renders it raw, exactly as
// Argus predicts, so the chain check passes for a send that mixes it with uqor (probe-textual.mts, "diff: []").
const IBC = "ibc/0471F1C4E7AFD3F07702BEF6DC365268D64570F7C1FDC98EA6098DD6DE59817B";

const cvm = (o: { targetContract?: string; payload: `0x${string}`; asyncGasLimit?: bigint }) =>
  decodeMessage(
    MSG_CROSSVM_CALL,
    qorechainTypes.crossvm.MsgCrossVMCall.encode(
      qorechainTypes.crossvm.MsgCrossVMCall.fromPartial({
        sender: T, sourceVm: "cosmos", targetVm: "evm", targetContract: o.targetContract ?? VAULT,
        payload: Buffer.from(o.payload.slice(2), "hex"), funds: [], async: Boolean(o.asyncGasLimit), asyncGasLimit: o.asyncGasLimit ?? 0n,
      } as any),
    ).finish(),
  );

describe("F1: a multi-coin payment shows only the first coin in the intent", () => {
  // Coins in a MsgSend must be sorted by denom, and "ibc/..." sorts before "uqor".
  const amount = [{ denom: IBC, amount: "1" }, { denom: "uqor", amount: "1000000000" }];
  const msgBytes = MsgSend.encode({ fromAddress: T, toAddress: EVIL, amount }).finish();
  const body = TxBody.encode(TxBody.fromPartial({ messages: [{ typeUrl: MSG_SEND, value: msgBytes }], memo: "" })).finish();
  const auth = AuthInfo.encode(AuthInfo.fromPartial({ fee: { amount: [{ denom: "uqor", amount: "52500" }], gasLimit: 350000n } })).finish();

  it("the sentence the phone certifies as 'exactly this' mentions the 1000 QOR", () => {
    const s = summaryFromBytes(body, auth);
    const sentence = intentSentence(s.messages, T)!;
    // Intent Lock passes with this sentence, and the phone then prints "The transaction does exactly this."
    expect(checkIntent(intentMemo({ proposer: 0, sentence }), s.messages, T, 3).problems).toEqual([]);
    // Argus's own prediction of the chain's lines is self-consistent (the live node agreed, see probe).
    expect(compareScreens(expectedScreens("qorechain-diana", body, auth), expectedScreens("qorechain-diana", body, auth))).toEqual([]);
    expect(sentence).toContain("1000 QOR");
  });

  it("a payment of several denoms gets at least a warning", () => {
    const flags = assessRisk(summaryFromBytes(body, auth), T);
    expect(flags.length).toBeGreaterThan(0);
  });
});

describe("F2: a member-set change sentence only binds 32 bits of each key, and not the algorithm", () => {
  const base = (hashes: string[], algorithmId = 1): Intent => ({ type: "pqc.registerMultisig", sender: T, algorithmId, threshold: 2, memberKeyHashes: hashes });
  const real = ["a1b2c3d4" + "11".repeat(28), "e5f60718" + "22".repeat(28), "9a8b7c6d" + "33".repeat(28)];
  // An attacker key ground to share the first 8 hex digits of member 3's key hash (2^32 tries).
  const forged = [real[0], real[1], "9a8b7c6d" + "ee".repeat(28)];

  it("different keys give a different sentence", () => {
    expect(intentSentence([base(forged)], T)).not.toBe(intentSentence([base(real)], T));
  });
  it("a different signature algorithm gives a different sentence", () => {
    expect(intentSentence([base(real, 2)], T)).not.toBe(intentSentence([base(real, 1)], T));
  });
});

describe("F3: the fee is in neither the sentence nor the risk flags", () => {
  it("a fee of 1,000,000 QOR (the dashboard picks the gas) raises a flag", () => {
    const s: TxSummary = {
      messages: [{ type: "bank.send", from: T, to: EVIL, amount: [{ denom: "uqor", amount: "1000000" }] }],
      memo: "", timeoutHeight: "0", extensionOptions: [], nonCriticalExtensionOptions: [],
      fee: { amount: [{ denom: "uqor", amount: "1000000000000" }], gasLimit: "6666666666667", payer: "", granter: "" },
    };
    expect(assessRisk(s, T)).not.toEqual([]);
  });
});

describe("F4: an almost-unlimited approval is not flagged", () => {
  const abi = parseAbi(["function approve(address spender, uint256 amount)"]);
  it("approve(spender, 2^256 - 2) is HIGH like 2^256 - 1", () => {
    const m = cvm({ payload: encodeFunctionData({ abi, functionName: "approve", args: [EVM_EVIL, (1n << 256n) - 2n] }) });
    const flags = assessRisk({ messages: [m], memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "1", payer: "", granter: "" }, extensionOptions: [], nonCriticalExtensionOptions: [] }, T);
    expect(flags.some((f) => f.level === "HIGH" && /approval/i.test(f.title))).toBe(true);
  });
});

describe("F5: the EVM target contract is never checked to be an address", () => {
  const abi = parseAbi(["function setPaused(bool p)"]);
  it("a target that is two addresses glued together is refused or flagged", () => {
    // Reads as "0x9b5a...38b7" at a glance. go-ethereum's HexToAddress keeps the LAST 20 bytes.
    const m = cvm({ targetContract: VAULT + EVM_EVIL.slice(2), payload: encodeFunctionData({ abi, functionName: "setPaused", args: [true] }) });
    const sentence = intentSentence([m], T);
    const flags = assessRisk({ messages: [m], memo: "", timeoutHeight: "0", fee: { amount: [], gasLimit: "1", payer: "", granter: "" }, extensionOptions: [], nonCriticalExtensionOptions: [] }, T);
    expect(sentence === null || flags.some((f) => f.level === "CRITICAL")).toBe(true);
  });
});

describe("F6: invisible and direction-changing characters reach the intent sentence", () => {
  const abi = parseAbi(["function setNote(string n)"]);
  it("a setNote argument with U+202E (right-to-left override) is escaped or refused", () => {
    const m = cvm({ payload: encodeFunctionData({ abi, functionName: "setNote", args: ["ok‮"] }) });
    const pay: Intent = { type: "bank.send", from: T, to: EVIL, amount: [{ denom: "uqor", amount: "1000000000" }] };
    const sentence = intentSentence([m, pay], T);
    // On screen everything after the override, including "; Pay 1000 QOR to qor1...", is drawn mirrored.
    expect(sentence === null || !/[‪-‮⁦-⁩​-‏]/.test(sentence)).toBe(true);
  });
});

describe("F7: queued-call settings are not in the sentence", () => {
  const abi = parseAbi(["function setPaused(bool p)"]);
  it("two queued calls with different async gas limits have different sentences", () => {
    const p = encodeFunctionData({ abi, functionName: "setPaused", args: [true] });
    expect(intentSentence([cvm({ payload: p, asyncGasLimit: 1n })], T)).not.toBe(intentSentence([cvm({ payload: p, asyncGasLimit: 30_000_000n })], T));
  });
});
