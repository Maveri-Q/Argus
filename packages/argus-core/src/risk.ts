// Risk flags for a decoded QoreChain transaction. Ethereum Safe transactions use the same call rules (safe-xray.ts).
// CRITICAL means the phone makes the signer type a confirmation phrase before it will sign.
import type { Intent, TxSummary } from "./decode.ts";

export type Level = "CRITICAL" | "HIGH" | "MEDIUM" | "INFO";
export interface Flag {
  level: Level;
  message: number; // index of the message, -1 for the whole tx
  title: string;
  why: string;
  /** A change of who controls a wallet (owners or threshold). Still CRITICAL, so the phone still asks for the
   * typed phrase; the Safe X-Ray names it REVIEW instead of DO NOT SIGN, because teams do this on purpose too. */
  control?: true;
}

const MAX_UINT256 = (1n << 256n) - 1n;

export const CRITICAL_CALLS: Record<string, string> = {
  transferOwnership: "Hands control of this contract to another address. This is how Radiant lost its lending pools.",
  acceptOwnership: "Makes the treasury the owner of another contract. Check you meant to take it over.",
  renounceOwnership: "Leaves the contract with no owner. Nobody can ever run its admin functions again.",
  upgradeTo: "Replaces the contract's code. Whoever wrote the new code controls the contract.",
  upgradeToAndCall: "Replaces the contract's code and runs new code at once.",
  changeMasterCopy: "Replaces a Safe's code. Bybit lost its Safe this way (done through a delegatecall).",
  addOwnerWithThreshold: "Adds a new signer to a Safe.",
  removeOwner: "Removes a signer from a Safe.",
  changeThreshold: "Changes how many signers a Safe needs.",
  setFallbackHandler: "Lets another contract handle unknown calls to a Safe.",
  enableModule: "Gives a module full power over a Safe without signatures.",
  setGuard: "Puts a contract in charge of checking every Safe transaction.",
  swapOwner: "Replaces one Safe signer with another.",
  disableModule: "Removes a module from a Safe.",
};

function flagsFor(i: Intent, idx: number, treasury: string): Flag[] {
  const f: Flag[] = [];
  switch (i.type) {
    case "unknown":
      f.push({ level: "CRITICAL", message: idx, title: "Unknown message", why: `Argus cannot read ${i.typeUrl}, so you cannot know what it does.` });
      break;
    case "pqc.registerMultisig":
      f.push({ level: "CRITICAL", message: idx, title: "Member set change", why: "This changes who can approve treasury transactions." });
      break;
    case "bank.send":
      if (i.from !== treasury) f.push({ level: "CRITICAL", message: idx, title: "Not from this treasury", why: `Sends from ${i.from}.` });
      break;
    case "crossvm.call": {
      if (i.sender !== treasury) f.push({ level: "CRITICAL", message: idx, title: "Not from this treasury", why: `Sender is ${i.sender}.` });
      if (!i.call) {
        f.push({ level: "CRITICAL", message: idx, title: "Unknown contract call", why: "Argus cannot read the call data, so it could do anything the contract allows." });
        break;
      }
      const why = CRITICAL_CALLS[i.call.functionName];
      if (why) f.push({ level: "CRITICAL", message: idx, title: `Admin call: ${i.call.functionName}`, why });
      if (i.call.functionName === "approve" && BigInt(i.call.args[1]) === MAX_UINT256)
        f.push({ level: "HIGH", message: idx, title: "Unlimited approval", why: UNLIMITED_WHY });
      if (i.call.functionName === "setPaused" && i.call.args[0] === "false")
        f.push({ level: "HIGH", message: idx, title: "Unpause", why: "Turns releases back on." });
      if (i.call.functionName === "setPerReleaseLimit")
        f.push({ level: "HIGH", message: idx, title: "Release limit change", why: i.call.args[0] === "0" ? "Removes the release limit." : "Changes the most one release can move." });
      if (i.funds.length) f.push({ level: "HIGH", message: idx, title: "Sends QOR with the call", why: "Funds go to the contract." });
      if (i.async) f.push({ level: "HIGH", message: idx, title: "Queued call", why: "The call runs later, not in this transaction." });
      break;
    }
  }
  return f;
}

export function assessRisk(s: TxSummary, treasury: string): Flag[] {
  const flags = s.messages.flatMap((m, i) => flagsFor(m, i, treasury));
  if (s.messages.length === 0) flags.push({ level: "HIGH", message: -1, title: "No messages", why: "This transaction does nothing." });
  if (s.fee.granter || s.fee.payer) flags.push({ level: "HIGH", message: -1, title: "Someone else pays the fee", why: `payer ${s.fee.payer || "-"}, granter ${s.fee.granter || "-"}` });
  if (s.nonCriticalExtensionOptions.length) flags.push({ level: "HIGH", message: -1, title: "Extra extensions", why: s.nonCriticalExtensionOptions.join(", ") });
  return flags;
}

export const MAX_UINT = MAX_UINT256;
// HIGH, not CRITICAL: common practice, and not how Bybit, WazirX or Radiant were drained. Measured on 51 real
// Safe transactions (fixtures/normal-safe-txs.json): 5 normal batches approved without limit.
export const UNLIMITED_WHY = "Lets the spender take every token of this kind until the approval is removed. If the spender is ever hacked, so are you. Prefer the exact amount.";
export const hasCritical = (flags: Flag[]) => flags.some((f) => f.level === "CRITICAL");
