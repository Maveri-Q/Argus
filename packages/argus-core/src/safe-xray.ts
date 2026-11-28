// Safe X-Ray: read an Ethereum Safe (Gnosis Safe) transaction the way a careful signer should, with the
// same rules Argus uses for its own treasury. Deterministic: no AI decides anything here.
// Input is the Safe transaction fields, or raw execTransaction calldata.
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import { decodeCalldata } from "./decode.ts";
import { CRITICAL_CALLS, MAX_UINT, UNLIMITED_WHY, type Flag } from "./risk.ts";
import { SAFE_LIBS } from "./safe-libs.ts";
import { KNOWN_AUTOMATION } from "./trusted.ts";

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
  /** DO NOT SIGN: looks like an attack. REVIEW: changes who controls the wallet (legitimate teams do this, and so
   * do attackers who took over; same typed confirmation). CHECK CAREFULLY: unusual. LOOKS ROUTINE: nothing found. */
  verdict: "DO NOT SIGN" | "REVIEW" | "CHECK CAREFULLY" | "LOOKS ROUTINE";
}

/** The words shown for each verdict. */
export const VERDICT_TEXT: Record<XRay["verdict"], string> = {
  "DO NOT SIGN": "DO NOT SIGN: looks like an attack",
  REVIEW: "REVIEW: changes who controls the wallet",
  "CHECK CAREFULLY": "CHECK CAREFULLY",
  "LOOKS ROUTINE": "LOOKS ROUTINE",
};

/** A Safe's own owner and threshold functions, called on a Safe (not run inside it by a delegatecall). */
const SAFE_CONTROL = new Set(["addOwnerWithThreshold", "removeOwner", "swapOwner", "changeThreshold"]);

const ZERO = "0x0000000000000000000000000000000000000000";
const MULTISEND = parseAbi(["function multiSend(bytes transactions)"]);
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
/** MultiSend's packed batch: per call 1 byte operation, 20 to, 32 value, 32 length, then the data. */
export function decodeMultiSend(data: string): { operation: number; to: string; value: string; data: string }[] {
  const r = decodeFunctionData({ abi: MULTISEND, data: data as Hex });
  const b = (r.args[0] as string).slice(2);
  const out: { operation: number; to: string; value: string; data: string }[] = [];
  let i = 0;
  while (i < b.length) {
    if (i + 170 > b.length) throw new Error("MultiSend batch is cut short");
    const operation = parseInt(b.slice(i, i + 2), 16);
    const to = "0x" + b.slice(i + 2, i + 42);
    const value = BigInt("0x" + b.slice(i + 42, i + 106)).toString();
    const len = Number(BigInt("0x" + b.slice(i + 106, i + 170)));
    if (i + 170 + len * 2 > b.length) throw new Error("MultiSend call data runs past the batch");
    out.push({ operation, to, value, data: "0x" + b.slice(i + 170, i + 170 + len * 2) });
    i += 170 + len * 2;
  }
  return out;
}

const verdictOf = (flags: Flag[]): XRay["verdict"] =>
  flags.some((f) => f.level === "CRITICAL" && !f.control) ? "DO NOT SIGN"
  : flags.some((f) => f.control) ? "REVIEW"
  : flags.some((f) => f.level === "HIGH" || f.level === "MEDIUM") ? "CHECK CAREFULLY" : "LOOKS ROUTINE";

/** Delegatecall into one of Safe's own official libraries: judge what the library does, not the delegatecall. */
function officialLib(tx: SafeTx, addressBook: string[], depth: number): XRay | null {
  const lib = SAFE_LIBS[tx.to.toLowerCase()];
  if (!lib || tx.operation !== 1) return null;
  const name = `Safe's official ${lib.kind} (v${lib.version})`;
  if (lib.kind === "MultiSend" || lib.kind === "MultiSendCallOnly") {
    let calls;
    try {
      calls = decodeMultiSend(tx.data);
    } catch (e: any) {
      const flags: Flag[] = [{ level: "CRITICAL", message: -1, title: "Unreadable batch", why: `${name} was called, but the batch cannot be read: ${e.shortMessage ?? e.message}` }];
      return { english: [`Delegatecall into ${name} with a batch Argus cannot read.`], call: null, flags, verdict: verdictOf(flags) };
    }
    const english = [`Batch of ${calls.length} call${calls.length === 1 ? "" : "s"} through ${name}:`];
    const flags: Flag[] = depth > 0 ? [{ level: "HIGH", message: -1, title: "Batch inside a batch", why: "Unusual. Each call is still checked." }] : [];
    calls.forEach((c, k) => {
      const inner = xraySafeTx({ safe: tx.safe, ...c }, addressBook, depth + 1);
      english.push(...inner.english.map((e, j) => (j === 0 ? `  ${k + 1}. ${e}` : `     ${e}`)));
      flags.push(...inner.flags.map((f) => ({ ...f, title: `Call ${k + 1}: ${f.title}` })));
      if (lib.kind === "MultiSendCallOnly" && c.operation !== 0)
        flags.push({ level: "HIGH", message: -1, title: `Call ${k + 1}: will fail`, why: "MultiSendCallOnly refuses delegatecalls, so this batch will revert." });
    });
    return { english, call: null, flags, verdict: verdictOf(flags) };
  }
  const flags: Flag[] = [];
  const english: string[] = [];
  if (lib.kind === "SignMessageLib") {
    english.push(`Delegatecall into ${name}: the Safe signs an off-chain message.`);
    flags.push({ level: "MEDIUM", message: -1, title: "Signs a message as the Safe", why: "Apps can treat this as the Safe's approval (for example a token permit or an order). Check which app asked for it." });
  } else if (lib.kind === "CreateCall") {
    english.push(`Delegatecall into ${name}: the Safe deploys a new contract.`);
    flags.push({ level: "HIGH", message: -1, title: "Deploys a contract", why: "The new contract's code is not checked by Argus." });
  } else {
    english.push(`Delegatecall into ${name}: upgrades this Safe to an official Safe version.`);
    flags.push({ level: "HIGH", message: -1, title: "Safe upgrade", why: "Changes the Safe's own code, but only to an official Safe release fixed in that contract." });
  }
  return { english, call: null, flags, verdict: verdictOf(flags) };
}

export function xraySafeTx(tx: SafeTx, addressBook: string[] = [], depth = 0): XRay {
  if (depth > 2) {
    const flags: Flag[] = [{ level: "CRITICAL", message: -1, title: "Batches nested too deep", why: "Argus stops reading after 3 levels." }];
    return { english: ["Batches nested too deep to read."], call: null, flags, verdict: verdictOf(flags) };
  }
  const lib = officialLib(tx, addressBook, depth);
  if (lib) return lib;
  const flags: Flag[] = [];
  const to = tx.to.toLowerCase();
  const known = new Set(addressBook.map((a) => a.toLowerCase()));
  const data = tx.data && tx.data !== "0x" ? tx.data.replace(/^0x/, "") : "";
  const call = data ? decodeCalldata(data) : null;
  const toSelf = tx.safe && to === tx.safe.toLowerCase();
  const english: string[] = [];

  const what = !data ? "no call data" : call ? `${call.functionName}(${call.args.join(", ")})` : `an unknown function (selector 0x${data.slice(0, 8)})`;
  const auto = KNOWN_AUTOMATION[to];
  const autoFn = auto && data ? auto.selectors["0x" + data.slice(0, 8)] : undefined;
  if (tx.operation === 1 && auto && autoFn) {
    english.push(`DELEGATECALL into ${auto.name} v${auto.version} (a known automation contract), function ${autoFn.split("(")[0]}. Its code runs as the Safe.`);
    flags.push({ level: "HIGH", message: -1, title: `Delegatecall into ${auto.name}`, why: `This address is ${auto.name} v${auto.version}, checked against ${auto.sources[0]} on ${auto.checked}. Its code still runs as the Safe, and Argus does not read what it was told to do. Check the steps in the ${auto.app} app before signing.` });
    if (BigInt(tx.gasPrice || "0") > 0n || (tx.gasToken && tx.gasToken.toLowerCase() !== ZERO.toLowerCase()) || (tx.refundReceiver && tx.refundReceiver.toLowerCase() !== ZERO.toLowerCase()))
      flags.push({ level: "HIGH", message: -1, title: "Gas refund set", why: "The Safe will pay a refund to someone after running this. This can be used to drain it." });
    return { english, call, flags, verdict: verdictOf(flags) };
  }
  if (tx.operation === 1) {
    english.push(`DELEGATECALL into ${to}. Its code runs as the Safe itself, with ${what}.`);
    // Always CRITICAL, even for address-book contracts: "a contract I pay" is not "code I let run as my Safe".
    flags.push({ level: "CRITICAL", message: -1, title: "Delegatecall", why: "The other contract's code runs inside the Safe. It can rewrite the Safe's owners or replace its code, whatever the call looks like. Bybit and WazirX were both drained this way. Safe's own official libraries are recognised; this is not one of them." });
  } else if (tx.operation === 0) {
    english.push(`Call ${to}${toSelf ? " (the Safe itself)" : ""} with ${what}${BigInt(tx.value || "0") > 0n ? `, sending ${eth(tx.value)}` : ""}.`);
  } else {
    flags.push({ level: "CRITICAL", message: -1, title: "Unknown operation", why: `operation = ${tx.operation}; a Safe only knows 0 (call) and 1 (delegatecall).` });
  }

  if (data && !call) flags.push({ level: "HIGH", message: -1, title: "Unknown function", why: "Argus cannot read this call, so you cannot know what it does." });
  if (call) {
    const why = CRITICAL_CALLS[call.functionName];
    // Adding or swapping in an owner the team already put on its trusted list: still serious, but not a hijack sign.
    const newOwner = call.functionName === "addOwnerWithThreshold" ? call.args[0] : call.functionName === "swapOwner" ? call.args[2] : undefined;
    const control = SAFE_CONTROL.has(call.functionName) && tx.operation === 0 && Boolean(toSelf);
    if (why && toSelf && newOwner && known.has(newOwner.toLowerCase()))
      flags.push({ level: "HIGH", message: -1, title: `Owner change to a trusted address: ${call.functionName}`, why: `${why} The new owner ${newOwner} is on your trusted list. Still confirm with the team by voice: this gives that address signing power.` });
    else if (control)
      // Same friction as before (CRITICAL: typed phrase). Only the name differs: a planned owner change is normal
      // team work, and an attacker who took over does the same thing, so every signer must check it with the team.
      flags.push({ level: "CRITICAL", control: true, message: -1, title: `Changes who controls the wallet: ${call.functionName}`, why: `${why}${newOwner ? ` The new owner ${newOwner} is not on your trusted list.` : ""} Confirm with the team by voice before signing: done by the wrong person, this hands over the wallet.` });
    else if (why) flags.push({ level: "CRITICAL", message: -1, title: `Admin call: ${call.functionName}`, why });
    const newThreshold = call.functionName === "addOwnerWithThreshold" ? call.args[1] : call.functionName === "removeOwner" ? call.args[2] : call.functionName === "changeThreshold" ? call.args[0] : undefined;
    if (control && newThreshold === "1")
      flags.push({ level: "CRITICAL", message: -1, title: "Leaves one signer in control", why: "After this, one key alone can move everything. Attackers do this to take a wallet over." });
    if (call.functionName === "approve" && BigInt(call.args[1]) === MAX_UINT)
      flags.push({ level: "HIGH", message: -1, title: "Unlimited approval", why: UNLIMITED_WHY });
    if (call.functionName === "transferOwnership" && !known.has(call.args[0].toLowerCase()))
      flags.push({ level: "CRITICAL", message: -1, title: "New owner is unknown", why: `${call.args[0]} is not on your trusted list.` });
    if ((call.functionName === "transfer" || call.functionName === "approve") && !known.has(call.args[0].toLowerCase()))
      flags.push({ level: "MEDIUM", message: -1, title: "Recipient not on your trusted list", why: `${call.args[0]} is not on your trusted list.` });
  }
  if (!known.has(to) && !toSelf) flags.push({ level: "MEDIUM", message: -1, title: "Contract not on your trusted list", why: `${short(to)} is not on your trusted list.` });
  if (BigInt(tx.gasPrice || "0") > 0n || (tx.gasToken && tx.gasToken.toLowerCase() !== ZERO.toLowerCase()) || (tx.refundReceiver && tx.refundReceiver.toLowerCase() !== ZERO.toLowerCase()))
    flags.push({ level: "HIGH", message: -1, title: "Gas refund set", why: "The Safe will pay a refund to someone after running this. This can be used to drain it." });

  return { english, call, flags, verdict: verdictOf(flags) };
}
