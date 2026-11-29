// Risk flags for a decoded QoreChain transaction. Ethereum Safe transactions use the same call rules (safe-xray.ts).
// CRITICAL means the phone makes the signer type a confirmation phrase before it will sign.
import { formatCoin, type Intent, type TxSummary } from "./decode.ts";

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
const UNLIMITED_FROM = 1n << 128n;
/** A normal Argus fee is about 0.05 QOR. Above 1 QOR the signer must type the phrase. */
export const MAX_FEE_UQOR = 1_000_000n;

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
      if (i.amount.some((c) => c.denom !== "uqor"))
        f.push({ level: "HIGH", message: idx, title: "Sends a token other than QOR", why: `Sends ${i.amount.map((c) => c.denom).join(", ")}. Check every amount, not only the first.` });
      break;
    case "crossvm.call": {
      if (i.sender !== treasury) f.push({ level: "CRITICAL", message: idx, title: "Not from this treasury", why: `Sender is ${i.sender}.` });
      if (i.targetVm.toLowerCase() === "evm" && !/^0x[0-9a-f]{40}$/i.test(i.targetContract)) {
        f.push({ level: "CRITICAL", message: idx, title: "Not a contract address", why: `${i.targetContract} is not one 20-byte address, so you cannot know which contract runs.` });
        break;
      }
      if (!i.call) {
        f.push({ level: "CRITICAL", message: idx, title: "Unknown contract call", why: "Argus cannot read the call data, so it could do anything the contract allows." });
        break;
      }
      const why = CRITICAL_CALLS[i.call.functionName];
      if (why) f.push({ level: "CRITICAL", message: idx, title: `Admin call: ${i.call.functionName}`, why });
      // 2^128 or more is as good as unlimited (nobody reads a 39-digit number), not only exactly 2^256 - 1.
      if (i.call.functionName === "approve" && BigInt(i.call.args[1]) >= UNLIMITED_FROM)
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
  // The fee is not in the intent sentence, so it gets its own rule: a hacked dashboard could otherwise burn the
  // treasury into fees with every check green.
  const feeUqor = s.fee.amount.filter((c) => c.denom === "uqor").reduce((a, c) => a + BigInt(c.amount), 0n);
  if (feeUqor > MAX_FEE_UQOR) flags.push({ level: "CRITICAL", message: -1, title: "Very high fee", why: `The fee is ${s.fee.amount.map(formatCoin).join(" + ")}. A normal fee is about 0.05 QOR. The fee goes to validators and does not come back.` });
  if (s.fee.amount.some((c) => c.denom !== "uqor")) flags.push({ level: "HIGH", message: -1, title: "Fee in another token", why: `The fee is ${s.fee.amount.map(formatCoin).join(" + ")}.` });
  if (s.fee.granter || s.fee.payer) flags.push({ level: "HIGH", message: -1, title: "Someone else pays the fee", why: `payer ${s.fee.payer || "-"}, granter ${s.fee.granter || "-"}` });
  if (s.nonCriticalExtensionOptions.length) flags.push({ level: "HIGH", message: -1, title: "Extra extensions", why: s.nonCriticalExtensionOptions.join(", ") });
  return flags;
}

export const MAX_UINT = MAX_UINT256;
// HIGH, not CRITICAL: common practice, and not how Bybit, WazirX or Radiant were drained. Measured on 51 real
// Safe transactions (fixtures/normal-safe-txs.json): 5 normal batches approved without limit.
export const UNLIMITED_WHY = "Lets the spender take every token of this kind until the approval is removed. If the spender is ever hacked, so are you. Prefer the exact amount.";
export const hasCritical = (flags: Flag[]) => flags.some((f) => f.level === "CRITICAL");
