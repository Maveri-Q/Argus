// Safe X-Ray: read an Ethereum Safe (Gnosis Safe) transaction the way a careful signer should, with the
// same rules Argus uses for its own treasury. Deterministic: no AI decides anything here.
// Input is the Safe transaction fields, or raw execTransaction calldata.
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import { decodeCalldata } from "./decode.ts";
import { CRITICAL_CALLS, MAX_UINT, type Flag } from "./risk.ts";

export interface SafeTx {
  safe?: string; // the Safe's own address, if known
  to: string;
  value: string; // wei
  data: string; // 0x…
  operation: number; // 0 = CALL, 1 = DELEGATECALL
  safeTxGas?: string;
  baseGas?: string;
  gasPrice?: string;
  gasToken?: string;
  refundReceiver?: string;
}

export interface XRay {
  english: string[];
  call: { functionName: string; args: string[]; selector: string } | null;
  flags: Flag[];
  verdict: "DO NOT SIGN" | "CHECK CAREFULLY" | "LOOKS ROUTINE";
}

const ZERO = "0x0000000000000000000000000000000000000000";
const EXEC = parseAbi(["function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)"]);

/** Pull the Safe transaction out of raw execTransaction calldata. */
export function safeTxFromCalldata(calldata: string, safe?: string): SafeTx {
  const a = decodeFunctionData({ abi: EXEC, data: calldata.trim() as Hex }).args;
  return { safe, to: a[0], value: a[1].toString(), data: a[2], operation: a[3], safeTxGas: a[4].toString(), baseGas: a[5].toString(), gasPrice: a[6].toString(), gasToken: a[7], refundReceiver: a[8] };
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const eth = (wei: string) => {
  const w = BigInt(wei);
  const whole = w / 10n ** 18n, frac = (w % 10n ** 18n).toString().padStart(18, "0").replace(/0+$/, "");
  return `${whole}${frac ? "." + frac : ""} ETH`;
};

/**
 * @param addressBook lower-case addresses the treasury already knows (its tokens, payees, its own contracts).
 */
export function xraySafeTx(tx: SafeTx, addressBook: string[] = []): XRay {
  const flags: Flag[] = [];
  const to = tx.to.toLowerCase();
  const known = new Set(addressBook.map((a) => a.toLowerCase()));
  const data = tx.data && tx.data !== "0x" ? tx.data.replace(/^0x/, "") : "";
  const call = data ? decodeCalldata(data) : null;
  const toSelf = tx.safe && to === tx.safe.toLowerCase();
  const english: string[] = [];

  const what = !data ? "no call data" : call ? `${call.functionName}(${call.args.join(", ")})` : `an unknown function (selector 0x${data.slice(0, 8)})`;
  if (tx.operation === 1) {
    english.push(`DELEGATECALL into ${to}. Its code runs as the Safe itself, with ${what}.`);
    flags.push({ level: "CRITICAL", message: -1, title: "Delegatecall", why: "The other contract's code runs inside the Safe. It can rewrite the Safe's owners or replace its code, whatever the call looks like. Bybit and WazirX were both drained this way." });
  } else if (tx.operation === 0) {
    english.push(`Call ${to}${toSelf ? " (the Safe itself)" : ""} with ${what}${BigInt(tx.value || "0") > 0n ? `, sending ${eth(tx.value)}` : ""}.`);
  } else {
    flags.push({ level: "CRITICAL", message: -1, title: "Unknown operation", why: `operation = ${tx.operation}; a Safe only knows 0 (call) and 1 (delegatecall).` });
  }

  if (data && !call) flags.push({ level: "HIGH", message: -1, title: "Unknown function", why: "Argus cannot read this call, so you cannot know what it does." });
  if (call) {
    const why = CRITICAL_CALLS[call.functionName];
    if (why) flags.push({ level: "CRITICAL", message: -1, title: `Admin call: ${call.functionName}`, why });
    if (call.functionName === "approve" && BigInt(call.args[1]) === MAX_UINT)
      flags.push({ level: "CRITICAL", message: -1, title: "Unlimited approval", why: "Lets the spender take every token of this kind, forever." });
    if (call.functionName === "transferOwnership" && !known.has(call.args[0].toLowerCase()))
      flags.push({ level: "CRITICAL", message: -1, title: "New owner is unknown", why: `${call.args[0]} is not in your address book.` });
    if ((call.functionName === "transfer" || call.functionName === "approve") && !known.has(call.args[0].toLowerCase()))
      flags.push({ level: "MEDIUM", message: -1, title: "Recipient not in address book", why: `${call.args[0]} has not been used by this treasury before.` });
  }
  if (!known.has(to) && !toSelf) flags.push({ level: tx.operation === 1 ? "CRITICAL" : "MEDIUM", message: -1, title: "Contract not in address book", why: `${short(to)} is not one of this treasury's known contracts.` });
  if (BigInt(tx.gasPrice || "0") > 0n || (tx.gasToken && tx.gasToken.toLowerCase() !== ZERO.toLowerCase()) || (tx.refundReceiver && tx.refundReceiver.toLowerCase() !== ZERO.toLowerCase()))
    flags.push({ level: "HIGH", message: -1, title: "Gas refund set", why: "The Safe will pay a refund to someone after running this. This can be used to drain it." });

  const verdict = flags.some((f) => f.level === "CRITICAL") ? "DO NOT SIGN" : flags.some((f) => f.level === "HIGH" || f.level === "MEDIUM") ? "CHECK CAREFULLY" : "LOOKS ROUTINE";
  return { english, call, flags, verdict };
}
