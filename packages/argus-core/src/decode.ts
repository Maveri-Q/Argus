// Argus's own decoder: raw tx bytes -> a plain list of facts ("intents").
//
// The phone runs this on the exact bytes it is asked to sign. It also asks a QoreChain node to decode the
// same bytes (POST /cosmos/tx/v1beta1/decode) and turns that JSON into the same shape with
// summaryFromChainJson. compareSummaries must find no difference, or the phone refuses to sign.
// An attacker would have to break both our build and the chain's decoder in the same way.
//
// Anything this file does not understand is reported as "unknown" (and the risk engine makes that
// CRITICAL). It never guesses.
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { toHex, fromBase64 } from "@cosmjs/encoding";
import { sha256 } from "@noble/hashes/sha2.js";
import { qorechainTypes } from "@qorechain/sdk";
import { decodeFunctionData, parseAbi, type Abi } from "viem";
import { MsgRegisterPQCMultisig } from "./proto/multisig.ts";

export const MSG_SEND = "/cosmos.bank.v1beta1.MsgSend";
export const MSG_CROSSVM_CALL = "/qorechain.crossvm.v1.MsgCrossVMCall";
export const MSG_REGISTER_PQC_MULTISIG = "/qorechain.pqc.v1.MsgRegisterPQCMultisig";

export interface Coin {
  denom: string;
  amount: string;
}

/** A contract function call Argus could read from the calldata. */
export interface DecodedCall {
  functionName: string;
  args: string[]; // each argument as a plain string (addresses lower-case, numbers in base 10)
  selector: string; // 0x + 8 hex
}

export type Intent =
  | { type: "bank.send"; from: string; to: string; amount: Coin[] }
  | {
      type: "crossvm.call";
      sender: string;
      targetVm: string;
      targetContract: string; // lower-case
      payloadHex: string;
      funds: Coin[];
      async: boolean;
      asyncGasLimit: string;
      asyncMaxFactor: string;
      call: DecodedCall | null; // null = calldata Argus could not read
    }
  | {
      type: "pqc.registerMultisig";
      sender: string;
      algorithmId: number;
      threshold: number;
      memberKeyHashes: string[]; // SHA-256 of each ML-DSA-87 public key, hex, in order
    }
  | { type: "unknown"; typeUrl: string };

export interface TxSummary {
  messages: Intent[];
  memo: string;
  timeoutHeight: string;
  fee: { amount: Coin[]; gasLimit: string; payer: string; granter: string };
  extensionOptions: string[]; // type URLs, in order
  nonCriticalExtensionOptions: string[];
}

/** ABIs Argus knows how to read: our vault, ERC-20, and the admin calls the risk engine watches for. */
export const KNOWN_ABI: Abi = parseAbi([
  // ArgusVault
  "function setNote(string n)",
  "function setPaused(bool p)",
  "function setPerReleaseLimit(uint256 limit)",
  "function release(address token, address to, uint256 amount)",
  // Ownable / Ownable2Step
  "function transferOwnership(address newOwner)",
  "function acceptOwnership()",
  "function renounceOwnership()",
  // ERC-20
  "function transfer(address to, uint256 amount)",
  "function approve(address spender, uint256 amount)",
  "function transferFrom(address from, address to, uint256 amount)",
  // Proxies and Safe admin (from the Bybit / Radiant / WazirX hacks)
  "function upgradeTo(address newImplementation)",
  "function upgradeToAndCall(address newImplementation, bytes data)",
  "function changeMasterCopy(address _masterCopy)",
  "function addOwnerWithThreshold(address owner, uint256 _threshold)",
  "function removeOwner(address prevOwner, address owner, uint256 _threshold)",
  "function changeThreshold(uint256 _threshold)",
  "function setFallbackHandler(address handler)",
  "function enableModule(address module)",
  "function setGuard(address guard)",
  "function swapOwner(address prevOwner, address oldOwner, address newOwner)",
  "function disableModule(address prevModule, address module)",
]);

function argToString(v: unknown): string {
  if (typeof v === "string") return /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : v;
  if (typeof v === "bigint" || typeof v === "number" || typeof v === "boolean") return String(v);
  if (v instanceof Uint8Array) return "0x" + toHex(v);
  return JSON.stringify(v);
}

export function decodeCalldata(payloadHex: string): DecodedCall | null {
  if (payloadHex.length < 8) return null;
  try {
    const r = decodeFunctionData({ abi: KNOWN_ABI, data: ("0x" + payloadHex) as `0x${string}` });
    return {
      functionName: r.functionName,
      args: (r.args ?? []).map(argToString),
      selector: "0x" + payloadHex.slice(0, 8),
    };
  } catch {
    return null;
  }
}

const coins = (xs: readonly { denom: string; amount: string }[] | undefined): Coin[] =>
  (xs ?? []).map((c) => ({ denom: c.denom, amount: c.amount }));
const keyHash = (k: Uint8Array) => toHex(sha256(k));

function crossvmIntent(m: {
  sender: string;
  targetVm: string;
  targetContract: string;
  payload: Uint8Array;
  funds: Coin[];
  async: boolean;
  asyncGasLimit: string;
  asyncMaxFactor: string;
}): Intent {
  const payloadHex = toHex(m.payload);
  return {
    type: "crossvm.call",
    sender: m.sender,
    targetVm: m.targetVm,
    targetContract: m.targetContract.toLowerCase(),
    payloadHex,
    funds: coins(m.funds),
    async: m.async,
    asyncGasLimit: m.asyncGasLimit || "0",
    asyncMaxFactor: m.asyncMaxFactor || "0",
    call: m.targetVm === "evm" ? decodeCalldata(payloadHex) : null,
  };
}

/** Decode one message from its protobuf bytes. Unknown type URLs are reported, never guessed. */
export function decodeMessage(typeUrl: string, value: Uint8Array): Intent {
  switch (typeUrl) {
    case MSG_SEND: {
      const m = MsgSend.decode(value);
      return { type: "bank.send", from: m.fromAddress, to: m.toAddress, amount: coins(m.amount) };
    }
    case MSG_CROSSVM_CALL: {
      const m = qorechainTypes.crossvm.MsgCrossVMCall.decode(value);
      return crossvmIntent({ ...m, funds: coins(m.funds), asyncGasLimit: String(m.asyncGasLimit), asyncMaxFactor: String(m.asyncMaxFactor) });
    }
    case MSG_REGISTER_PQC_MULTISIG: {
      const m = MsgRegisterPQCMultisig.decode(value);
      return {
        type: "pqc.registerMultisig",
        sender: m.sender,
        algorithmId: Number(m.algorithmId),
        threshold: Number(m.threshold),
        memberKeyHashes: m.publicKeys.map(keyHash),
      };
    }
    default:
      return { type: "unknown", typeUrl };
  }
}

/** Our own decode of the bytes the members sign. */
export function summaryFromBytes(bodyBytes: Uint8Array, authInfoBytes: Uint8Array): TxSummary {
  const body = TxBody.decode(bodyBytes);
  const auth = AuthInfo.decode(authInfoBytes);
  return {
    messages: body.messages.map((a) => decodeMessage(a.typeUrl, a.value)),
    memo: body.memo,
    timeoutHeight: body.timeoutHeight.toString(),
    fee: {
      amount: coins(auth.fee?.amount),
      gasLimit: (auth.fee?.gasLimit ?? 0n).toString(),
      payer: auth.fee?.payer ?? "",
      granter: auth.fee?.granter ?? "",
    },
    extensionOptions: body.extensionOptions.map((a) => a.typeUrl),
    nonCriticalExtensionOptions: body.nonCriticalExtensionOptions.map((a) => a.typeUrl),
  };
}

/** The same summary, built from a QoreChain node's JSON for the tx (decode endpoint or a tx query). */
export function summaryFromChainJson(tx: any): TxSummary {
  const msg = (m: any): Intent => {
    switch (m["@type"]) {
      case MSG_SEND:
        return { type: "bank.send", from: m.from_address, to: m.to_address, amount: coins(m.amount) };
      case MSG_CROSSVM_CALL:
        return crossvmIntent({
          sender: m.sender,
          targetVm: m.target_vm,
          targetContract: m.target_contract,
          payload: fromBase64(m.payload ?? ""),
          funds: coins(m.funds),
          async: Boolean(m.async),
          asyncGasLimit: String(m.async_gas_limit ?? "0"),
          asyncMaxFactor: String(m.async_max_factor ?? "0"),
        });
      case MSG_REGISTER_PQC_MULTISIG:
        return {
          type: "pqc.registerMultisig",
          sender: m.sender,
          algorithmId: Number(m.algorithm_id),
          threshold: Number(m.threshold),
          memberKeyHashes: (m.public_keys ?? []).map((k: string) => keyHash(fromBase64(k))),
        };
      default:
        return { type: "unknown", typeUrl: String(m["@type"]) };
    }
  };
  const fee = tx.auth_info?.fee ?? {};
  return {
    messages: (tx.body?.messages ?? []).map(msg),
    memo: tx.body?.memo ?? "",
    timeoutHeight: String(tx.body?.timeout_height ?? "0"),
    fee: { amount: coins(fee.amount), gasLimit: String(fee.gas_limit ?? "0"), payer: fee.payer ?? "", granter: fee.granter ?? "" },
    extensionOptions: (tx.body?.extension_options ?? []).map((a: any) => a["@type"]),
    nonCriticalExtensionOptions: (tx.body?.non_critical_extension_options ?? []).map((a: any) => a["@type"]),
  };
}

/** Every field that differs between two summaries, as "path: ours vs theirs". Empty = they agree. */
export function compareSummaries(ours: TxSummary, theirs: TxSummary): string[] {
  const out: string[] = [];
  const walk = (a: any, b: any, path: string) => {
    if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      if (Array.isArray(a) !== Array.isArray(b)) out.push(`${path}: shape differs`);
      for (const k of keys) walk(a[k], b[k], path ? `${path}.${k}` : k);
      return;
    }
    if (a !== b) out.push(`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  };
  walk(ours, theirs, "");
  return out;
}

// ---- plain English

/** "1.5 QOR" for uqor (exact, no floating point). Other denoms are shown raw. */
export function formatCoin(c: Coin): string {
  if (c.denom !== "uqor") return `${c.amount} ${c.denom}`;
  const s = c.amount.padStart(7, "0");
  const whole = s.slice(0, -6).replace(/^0+(?=\d)/, "");
  const frac = s.slice(-6).replace(/0+$/, "");
  return `${whole}${frac ? "." + frac : ""} QOR`;
}
const fmtCoins = (cs: Coin[]) => (cs.length ? cs.map(formatCoin).join(" + ") : "nothing");

export function describeIntent(i: Intent): string {
  switch (i.type) {
    case "bank.send":
      return `Send ${fmtCoins(i.amount)} from ${i.from} to ${i.to}`;
    case "crossvm.call": {
      const what = i.call
        ? `${i.call.functionName}(${i.call.args.join(", ")})`
        : `an unknown function (data starts ${i.payloadHex.slice(0, 8) || "empty"})`;
      const funds = i.funds.length ? `, sending ${fmtCoins(i.funds)}` : "";
      return `Call ${what} on ${i.targetVm.toUpperCase()} contract ${i.targetContract}${funds}${i.async ? " (queued)" : ""}`;
    }
    case "pqc.registerMultisig":
      return `Change the treasury's post-quantum member set: ${i.memberKeyHashes.length} keys, ${i.threshold} must sign`;
    case "unknown":
      return `A message Argus cannot read: ${i.typeUrl}`;
  }
}
