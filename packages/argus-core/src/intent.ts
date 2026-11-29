// Intent Lock. The proposer's phone writes a plain sentence of what the transaction does into the memo, and the
// proposer's round-1 ML-DSA-87 signature covers the memo along with everything else. So the intent is signed by a
// member, every later signature covers it too, and it ends up on chain for good (the memo, plus that signature
// inside the PQCMultisigSignature extension).
//
// The sentence is made by code from the decoded messages, never typed. Every other phone makes the sentence again
// from what the bytes actually do and refuses if it differs from the signed one. The proposer may add a label for
// the recipient and a reason; those are the proposer's own words, shown as such, and not checked.
//
// Why not a separate intent signature in the memo: QoreChain allows 256 bytes of memo (x/auth
// max_memo_characters = 256, read 27 Nov 2026) and an ML-DSA-87 signature is 4627 bytes.
import type { Coin, Intent } from "./decode.ts";
import { formatCoin } from "./decode.ts";

export const MAX_MEMO_BYTES = 256;
const HEAD = /^Argus intent v1, member (\d+): /;

export interface SignedIntent {
  proposer: number; // member slot, 0-based
  sentence: string; // generated from the messages
  label?: string; // proposer's words for the recipient
  reason?: string; // proposer's words
}

const coins = (cs: Coin[]) => (cs.length ? cs.map(formatCoin).join(" + ") : "nothing");
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;
const algorithmName = (id: number) => (id === 1 ? "ML-DSA-87" : `algorithm ${id}`);
/** Invisible and direction-changing characters (control and format, e.g. U+202E) written as \u{202e}, so they
 * cannot hide or reorder the rest of the sentence on screen. */
export const visible = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);

/** The one sentence for these messages, or null if Argus cannot say what they do. */
export function intentSentence(messages: Intent[], treasury: string): string | null {
  const parts: string[] = [];
  for (const m of messages) {
    switch (m.type) {
      case "bank.send":
        parts.push(m.from === treasury ? `Pay ${coins(m.amount)} to ${m.to}` : `Move ${coins(m.amount)} from ${m.from} to ${m.to}`);
        break;
      case "crossvm.call": {
        if (!m.call) return null;
        // An EVM target must be exactly one 20-byte address. Anything else is not something Argus can name.
        if (m.targetVm.toLowerCase() === "evm" && !EVM_ADDRESS.test(m.targetContract)) return null;
        const funds = m.funds.length ? `, sending ${coins(m.funds)}` : "";
        const queued = m.async ? `, queued (gas ${m.asyncGasLimit}, max factor ${m.asyncMaxFactor})` : "";
        parts.push(`On ${m.targetVm.toUpperCase()} contract ${m.targetContract}, call ${m.call.functionName}(${m.call.args.map((a) => visible(JSON.stringify(a))).join(", ")})${funds}${queued}`);
        break;
      }
      case "pqc.registerMultisig":
        // 16 hex digits (64 bits) of each key hash: far too many to grind a look-alike key. The algorithm is named.
        parts.push(`Replace the member set: ${m.memberKeyHashes.length} ${algorithmName(m.algorithmId)} members (keys ${m.memberKeyHashes.map((h) => h.slice(0, 16)).join(", ")}), ${m.threshold} must sign`);
        break;
      default:
        return null;
    }
  }
  return parts.length ? parts.join("; ") : null;
}

const clean = (s?: string) => (s ?? "").replace(/[\r\n|]+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").replace(/\s+/g, " ").trim();

/** The memo text. Throws if it does not fit in 256 bytes (then shorten the label or reason). */
export function intentMemo(i: SignedIntent): string {
  let memo = `Argus intent v1, member ${i.proposer + 1}: ${i.sentence}`;
  if (clean(i.label)) memo += ` | to: ${clean(i.label)}`;
  if (clean(i.reason)) memo += ` | why: ${clean(i.reason)}`;
  const n = new TextEncoder().encode(memo).length;
  if (n > MAX_MEMO_BYTES) throw new Error(`The intent is ${n} bytes; QoreChain allows ${MAX_MEMO_BYTES}. Shorten the label or reason.`);
  const back = parseIntentMemo(memo);
  if (!back || back.sentence !== i.sentence || back.proposer !== i.proposer)
    throw new Error('The transaction text contains " | to: " or " | why: ", which Argus uses to separate parts. Change it.');
  return memo;
}

/** Read the memo. null = no Argus intent in it. */
export function parseIntentMemo(memo: string): SignedIntent | null {
  const m = memo.match(HEAD);
  if (!m) return null;
  let rest = memo.slice(m[0].length);
  const out: SignedIntent = { proposer: Number(m[1]) - 1, sentence: "" };
  const why = rest.lastIndexOf(" | why: ");
  // The proposer's own words are shown with hidden characters made visible (a memo can be written by hand).
  if (why >= 0) { out.reason = visible(rest.slice(why + 8)); rest = rest.slice(0, why); }
  const to = rest.lastIndexOf(" | to: ");
  if (to >= 0) { out.label = visible(rest.slice(to + 7)); rest = rest.slice(0, to); }
  out.sentence = rest;
  return out;
}

/**
 * Compare the signed intent with what the bytes do. Returns the problems in plain words (empty = it matches).
 * The proposer's signature is checked separately (Cross-Check), because only the caller has the member keys.
 */
export function checkIntent(memo: string, messages: Intent[], treasury: string, memberCount: number): { intent: SignedIntent | null; problems: string[] } {
  const intent = parseIntentMemo(memo);
  if (!intent) return { intent, problems: ["No signed intent. Argus proposals say in the memo what they do, and a member signs it."] };
  const problems: string[] = [];
  if (!Number.isInteger(intent.proposer) || intent.proposer < 0 || intent.proposer >= memberCount)
    problems.push(`The intent claims to come from member ${intent.proposer + 1}, but this treasury has ${memberCount} members.`);
  const actual = intentSentence(messages, treasury);
  if (actual === null) problems.push("Argus cannot say in words what this transaction does, so it cannot match it to an intent.");
  else if (actual !== intent.sentence) problems.push(`The signed intent says "${intent.sentence}", but the transaction does this: "${actual}".`);
  return { intent, problems };
}
