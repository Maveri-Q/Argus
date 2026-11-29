// Judge Mode (DEMO ONLY, testnet). A stranger tries Argus in under 2 minutes, with no friends to co-sign:
// two server bots are the other members of a brand-new 2-of-3 treasury, and the judge is the third.
//
// The bots are NOT a shortcut around the checks. Each bot runs the same reviewProposal() a phone runs
// (Intent Lock, Cross-Check, the chain's own reading) and then stricter rules on top (botVerdict). They hold
// keys only for demo treasuries, and the funder only ever sends tiny amounts.
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { fromBase64 } from "@cosmjs/encoding";
import { deriveNativeAccount, derivePqcCanonical } from "@qorechain/sdk";
import { deriveSealKeys } from "@qorechain/qoreseal";
import { ChainSocket, simulateTx, broadcastTx, txByHash, fetchMemberSet } from "./chain.ts";
import { fetchBaseAccount, sendOwnTx, DENOM } from "./join.ts";
import { makeTreasuryKey, type TreasuryKey } from "./treasury.ts";
import { MsgRegisterPQCMultisig } from "./proto/multisig.ts";
import { ALGORITHM_ML_DSA_87, multisigDirectAuthInfo, directSignDocBytes, assembleMultisigTx } from "./multisig.ts";
import { MSG_SEND, decodeMessage } from "./decode.ts";
import { intentMemo, intentSentence } from "./intent.ts";
import { buildProposal, signRound1, type Proposal } from "./proposal.ts";
import type { MemberKeys, Review } from "./signer.ts";

export const DEMO_LIMITS = {
  /** Sent to the judge's own address: enough for the one key registration (about 0.1 QOR in fees). */
  judgeUqor: 300_000n,
  /** Sent to the new demo treasury: the member-set registration plus a few test payments. */
  treasuryUqor: 400_000n,
  /** The bots refuse any payment above this. */
  maxPaymentUqor: 100_000n,
  /** New demo treasuries per address of the visitor (per day) and in total (per day). */
  perIpPerDay: 3,
  perDay: 20,
  /** "Tamper with this" tries per judge per day (each one is checked by a bot, so it costs the relay work). */
  tampersPerDay: 30,
  /** The funder stops below this balance, and says so. */
  funderFloorUqor: 1_000_000n,
};

/** Stand-in attacker address for "Try the attack" (20 bytes 0x00..0x13). Nobody holds its key. */
export const DEMO_ATTACKER = "qor1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnxrkp9w";

/** One recovery phrase -> the member's keys, derived the same way the scripts and Argus Eye derive them. */
export async function memberFromMnemonic(mnemonic: string): Promise<MemberKeys> {
  const m = mnemonic.trim().toLowerCase().split(/\s+/).join(" ");
  const classical = await deriveNativeAccount(m);
  const pqc = derivePqcCanonical(classical.address, m);
  return {
    address: classical.address,
    classicalPublicKey: classical.publicKey,
    classicalPrivateKey: classical.privateKey,
    pqPublicKey: pqc.publicKey,
    pqSecretKey: pqc.secretKey,
    sealKeys: deriveSealKeys({ mnemonic: m, index: 0 }),
  };
}

/** The demo treasury for these two bots and this judge: a classical 2-of-3 multisig, members sorted by address. */
export const demoTreasuryKey = (bots: [MemberKeys, MemberKeys], judgeClassicalPublicKey: Uint8Array): TreasuryKey =>
  makeTreasuryKey([bots[0].classicalPublicKey, bots[1].classicalPublicKey, judgeClassicalPublicKey], 2);

/** One transaction from the funder: test QOR to the judge and to the new treasury. Signed with both keys: the chain
 * refuses classical-only sends from an account without a post-quantum key (code 8, tested 28 Nov). */
export function fundDemo(c: ChainSocket, chainId: string, funder: MemberKeys, judge: string, treasury: string): Promise<string> {
  const send = (to: string, amount: bigint) => ({
    typeUrl: MSG_SEND,
    value: MsgSend.encode({ fromAddress: funder.address, toAddress: to, amount: [{ denom: DENOM, amount: amount.toString() }] }).finish(),
  });
  return sendOwnTx(c, chainId, funder, [send(judge, DEMO_LIMITS.judgeUqor), send(treasury, DEMO_LIMITS.treasuryUqor)], "argus judge mode: test QOR (DEMO ONLY)", "hybrid");
}

/**
 * The new treasury registers its post-quantum member set. The chain wants this first transaction signed by
 * the classical multisig only (the "bootstrap"); the two bots give those 2 of 3 signatures. Every member's
 * ML-DSA-87 key must already be registered on chain with proof of possession, the judge's included.
 */
export async function registerDemoMemberSet(c: ChainSocket, chainId: string, t: TreasuryKey, bots: [MemberKeys, MemberKeys], pqKeyOf: (address: string) => Uint8Array): Promise<string> {
  const acc = await fetchBaseAccount(c, t.address);
  if (!acc) throw new Error("The demo treasury has no QOR yet.");
  const msg = {
    typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCMultisig",
    value: MsgRegisterPQCMultisig.encode({
      sender: t.address,
      algorithmId: ALGORITHM_ML_DSA_87,
      threshold: t.threshold,
      publicKeys: t.memberOrder.map(pqKeyOf),
      proofsOfPossession: t.memberOrder.map(() => new Uint8Array(0)),
    }).finish(),
  };
  const slots = bots.map((b) => t.memberOrder.indexOf(b.address)).sort((a, b) => a - b);
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: [msg], memo: "argus judge mode: register member set (DEMO ONLY)" })).finish();
  const build = async (gas: bigint) => {
    const fee = { amount: [{ denom: DENOM, amount: String(Math.ceil(Number(gas) * 0.15)) }], gasLimit: gas, payer: "", granter: "" };
    const authInfoBytes = AuthInfo.encode(multisigDirectAuthInfo(t.pubkey, slots, acc.sequence, fee)).finish();
    const doc = SignDoc.decode(directSignDocBytes(bodyBytes, authInfoBytes, chainId, acc.accountNumber));
    const sigs: Uint8Array[] = [];
    for (const slot of slots) {
      const bot = bots.find((b) => b.address === t.memberOrder[slot])!;
      const w = await DirectSecp256k1Wallet.fromKey(bot.classicalPrivateKey, "qor");
      sigs.push(fromBase64((await w.signDirect(bot.address, doc)).signature.signature));
    }
    return assembleMultisigTx(bodyBytes, authInfoBytes, sigs);
  };
  let gas = 1_000_000n;
  try {
    const sim = await simulateTx(c, await build(gas));
    if (sim.gasUsed > 0n) gas = (sim.gasUsed * 13n) / 10n + 10_000n;
  } catch { /* keep the high limit; the broadcast reports any real problem */ }
  const res = await broadcastTx(c, await build(gas));
  if (res.code !== 0) throw new Error(`The chain refused the member set: code ${res.code} ${res.log}`);
  return waitForBlock(c, res.hash);
}

export async function waitForBlock(c: ChainSocket, hash: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const t = await txByHash(c, hash);
    if (t) {
      if (t.code !== 0) throw new Error(`Failed in block ${t.height}: code ${t.code} ${t.log}`);
      return hash;
    }
  }
  throw new Error(`Sent (${hash}), but not in a block after 60 seconds.`);
}

/** True once the treasury's member set is on chain. */
export async function demoTreasuryReady(c: ChainSocket, treasury: string): Promise<boolean> {
  return Boolean(await fetchMemberSet(c, treasury));
}

export interface BotVerdict {
  sign: boolean;
  reasons: string[]; // why not, or what was checked
}

/**
 * A bot's decision. First every check a member's phone runs (the Review). Then stricter rules, because nobody
 * is watching the bot: one payment only, from this treasury, small, proposed by the human member, nothing flagged.
 */
export function botVerdict(r: Review, humanSlot: number): BotVerdict {
  const reasons: string[] = [...r.refusals];
  if (r.critical) reasons.push("A CRITICAL warning: bots never sign those.");
  if (r.flags.some((f) => f.level === "HIGH")) reasons.push("A HIGH warning: bots never sign those.");
  if (r.summary.messages.length !== 1 || r.summary.messages[0].type !== "bank.send") reasons.push("Bots only sign one plain payment.");
  else {
    const m = r.summary.messages[0];
    const total = m.amount.filter((x) => x.denom === DENOM).reduce((s, x) => s + BigInt(x.amount), 0n);
    if (m.from !== r.proposal.treasury) reasons.push("The payment is not from this treasury.");
    if (m.amount.some((x) => x.denom !== DENOM)) reasons.push("Bots only sign QOR payments.");
    if (total > DEMO_LIMITS.maxPaymentUqor) reasons.push(`More than ${Number(DEMO_LIMITS.maxPaymentUqor) / 1e6} QOR: too much for a demo.`);
  }
  if (r.intent && r.intent.proposer !== humanSlot) reasons.push("Bots only sign what the human member proposed.");
  if (!r.ok) return { sign: false, reasons };
  if (reasons.length) return { sign: false, reasons };
  return { sign: true, reasons: [`Intent matches the bytes: "${r.intent?.sentence}"`, ...r.crossCheck.map((c) => `Member ${c.slot + 1}'s ML-DSA-87 signature verified over these bytes`), "QoreChain reads the bytes the same way"] };
}

/** What the judge, playing the hacker, changes in a proposal a bot made and signed. "none" is the control. */
export type DemoTamper = "none" | "recipient" | "amount" | "recipient+intent";
export const DEMO_TAMPERS: { id: DemoTamper; label: string; expect: string }[] = [
  { id: "none", label: "Change nothing (the control)", expect: "Every check passes. The checks read the bytes; they do not refuse everything." },
  { id: "recipient", label: "Swap the recipient", expect: "Caught by Intent Lock and Cross-Check." },
  { id: "amount", label: "Raise the amount", expect: "Caught by Intent Lock and Cross-Check." },
  { id: "recipient+intent", label: "Swap the recipient and rewrite the intent to match (sneaky)", expect: "Intent Lock is fooled, because the sentence now matches. Cross-Check still catches it: the bot signed different bytes." },
];
const HONEST_UQOR = 50_000n;

/**
 * "Tamper with this": a bot proposes an honest payment to the funder and signs it (round 1). Then the judge, playing
 * a hacked relay, picks what to change. The served proposal keeps the bot's signature over the honest bytes.
 * Nothing here is ever broadcast.
 */
export function demoTamper(o: {
  chainId: string; treasury: string; t: TreasuryKey; accountNumber: bigint; sequence: bigint; proposer: MemberKeys; honestTo: string; humanSlot: number;
  change: DemoTamper; to?: string; uqor?: bigint;
}): { honest: Proposal; served: Proposal; proposerSlot: number; proposerSig: Uint8Array } {
  const slot = o.t.memberOrder.indexOf(o.proposer.address);
  const send = (to: string, amount: bigint) => ({ typeUrl: MSG_SEND, value: MsgSend.encode({ fromAddress: o.treasury, toAddress: to, amount: [{ denom: DENOM, amount: amount.toString() }] }).finish() });
  const memoFor = (msg: { typeUrl: string; value: Uint8Array }, label: string) =>
    intentMemo({ proposer: slot, sentence: intentSentence([decodeMessage(msg.typeUrl, msg.value)], o.treasury)!, label, reason: "return test QOR" });
  const make = (msg: { typeUrl: string; value: Uint8Array }, memo: string) => buildProposal({
    chainId: o.chainId, treasury: o.treasury, multisig: o.t.pubkey, accountNumber: o.accountNumber, sequence: o.sequence,
    messages: [msg], memo, gas: 350_000n, classicalSigners: [slot, o.humanSlot].sort((a, b) => a - b), title: "Pay 0.05 QOR to Argus demo funder",
  });
  const honestMsg = send(o.honestTo, HONEST_UQOR);
  const honestMemo = memoFor(honestMsg, "Argus demo funder");
  const honest = make(honestMsg, honestMemo);
  const to = o.to ?? DEMO_ATTACKER;
  const uqor = o.uqor ?? 5_000_000n;
  let served = honest;
  if (o.change === "recipient") served = make(send(to, HONEST_UQOR), honestMemo);
  else if (o.change === "amount") served = make(send(o.honestTo, uqor), honestMemo);
  else if (o.change === "recipient+intent") { const m = send(to, HONEST_UQOR); served = make(m, memoFor(m, "Argus demo funder")); }
  return { honest, served, proposerSlot: slot, proposerSig: signRound1(honest, o.proposer.pqSecretKey) };
}

/** Which Argus checks a review's refusals come from, by name. */
export function caughtBy(r: Pick<Review, "refusals" | "crossCheck" | "chainAgrees">): string[] {
  const out: string[] = [];
  if (r.refusals.some((x) => /The signed intent says|intent claims|match it to an intent|no signed intent/i.test(x))) out.push("Intent Lock");
  if (r.crossCheck.some((c) => !c.ok)) out.push("Cross-Check");
  if (!r.chainAgrees) out.push("Chain check");
  if (r.refusals.some((x) => /do not match the code you scanned/i.test(x))) out.push("Proposal id");
  return out;
}
