// Step 9 (TESTNET): the full proposal flow the apps use, with argus-core's proposal.ts.
//   dashboard builds a proposal -> each phone checks + signs round 1 (ML-DSA-87) -> combine ->
//   phones check the final body + sign round 2 (classical DIRECT) -> assemble -> simulate (-> broadcast)
// Default: simulate only (free, nothing sent). Pass --broadcast to send it.
// Usage: tsx scripts/09-proposal-flow.ts [--broadcast] [uqor]
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import {
  makeTreasuryKey,
  multisigDirectAuthInfo,
  proposalId,
  proposalFingerprint,
  checkProposal,
  signRound1,
  verifyRound1,
  finalBodyBytes,
  checkFinalBody,
  round2SignDoc,
  assembleProposal,
  summaryFromBytes,
  summaryFromChainJson,
  compareSummaries,
  describeIntent,
  assessRisk,
  type Proposal,
} from "../packages/argus-core/src/index.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { accountInfo, simulate, broadcastAndWait, GAS_PRICE_UQOR } from "./lib/multisig-tx.ts";

const broadcast = process.argv.includes("--broadcast");
const amount = process.argv.find((a) => /^\d+$/.test(a)) ?? "100000";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const bySlot = treasury.memberOrder.map((a) => members.find((m) => m.classical.address === a)!);
const alice = members.find((m) => m.name === "alice")!;
const chain = { chainId: NET.chainId, ...(await accountInfo(treasury.address)) };

// ---- dashboard: build the proposal
function build(gas: bigint): Proposal {
  const body: TxBody = {
    messages: [{
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: MsgSend.encode({ fromAddress: treasury.address, toAddress: alice.classical.address, amount: [{ denom: NET.denom, amount }] }).finish(),
    }],
    memo: "argus: proposal flow (two rounds)",
    timeoutHeight: 0n,
    extensionOptions: [],
    nonCriticalExtensionOptions: [],
  };
  const fee = { amount: [{ denom: NET.denom, amount: String(Math.ceil(Number(gas) * GAS_PRICE_UQOR)) }], gasLimit: gas, payer: "", granter: "" };
  const classicalSigners = [0, 2];
  return {
    v: 1,
    chainId: NET.chainId,
    treasury: treasury.address,
    accountNumber: chain.accountNumber.toString(),
    sequence: chain.sequence.toString(),
    bodyBytes: toBase64(TxBody.encode(body).finish()),
    authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, classicalSigners, chain.sequence, fee)).finish()),
    classicalSigners,
    title: `Send ${amount} uqor to alice`,
  };
}

async function run(p: Proposal) {
  // ---- each phone, round 1
  const problems = checkProposal(p, treasury.pubkey, chain);
  if (problems.length) throw new Error("checkProposal: " + problems.join("; "));
  const ours = summaryFromBytes(fromBase64(p.bodyBytes), fromBase64(p.authInfoBytes));
  const dec = await fetch(`${NET.rest}/cosmos/tx/v1beta1/decode`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: toBase64(assembleUnsigned(p)) }),
  }).then((r) => r.json() as any);
  const diff = compareSummaries(ours, summaryFromChainJson(dec.tx));
  if (diff.length) throw new Error("chain decode differs: " + diff.join("; "));

  const pqSlots = [0, 1];
  const sigs = new Map<number, Uint8Array>();
  for (const s of pqSlots) {
    const sig = signRound1(p, bySlot[s].pqc.secretKey);
    if (!verifyRound1(p, bySlot[s].pqc.publicKey, sig)) throw new Error("own PQ sig does not verify");
    sigs.set(s, sig);
  }
  // ---- relay/dashboard: combine
  const finalBody = finalBodyBytes(p, bySlot.length, sigs);
  // ---- each round-2 phone
  const memberPqKeys = bySlot.map((m) => m.pqc.publicKey);
  const fb = checkFinalBody(p, finalBody, memberPqKeys, treasury.threshold);
  if (fb.length) throw new Error("checkFinalBody: " + fb.join("; "));
  const doc = round2SignDoc(p, finalBody);
  const classical = new Map<number, Uint8Array>();
  for (const s of p.classicalSigners) {
    const w = await DirectSecp256k1Wallet.fromKey(bySlot[s].classical.privateKey, "qor");
    classical.set(s, fromBase64((await w.signDirect(bySlot[s].classical.address, doc)).signature.signature));
  }
  return { txBytes: assembleProposal(p, finalBody, classical), ours };
}

function assembleUnsigned(p: Proposal): Uint8Array {
  // TxRaw with no signatures, just for the node's decoder.
  return TxRaw.encode({ bodyBytes: fromBase64(p.bodyBytes), authInfoBytes: fromBase64(p.authInfoBytes), signatures: [] }).finish();
}

let p = build(1_000_000n);
const probe = await run(p);
const sim = await simulate(probe.txBytes);
if (!sim.ok) throw new Error("simulate: " + sim.error);
p = build((sim.gasUsed! * 13n) / 10n + 10_000n);
const { txBytes, ours } = await run(p);
const fp = proposalFingerprint(p);

console.log(`proposal ${proposalId(p).slice(0, 16)}…  "${p.title}"`);
console.log(`  ${ours.messages.map(describeIntent).join("\n  ")}`);
console.log(`  risk flags: ${JSON.stringify(assessRisk(ours, treasury.address))}`);
console.log(`  fingerprint: ${fp.words.join(" ")}  (${fp.shortHex})`);
console.log(`  chain decode agrees; PQ by members 0+1, classical by 0+2; simulate gas ${sim.gasUsed}`);
const sim2 = await simulate(txBytes);
console.log(`  final simulate: ${sim2.ok ? "ok, gas " + sim2.gasUsed : "FAILED " + sim2.error}`);
if (broadcast && sim2.ok) console.log(JSON.stringify(await broadcastAndWait(txBytes)));
