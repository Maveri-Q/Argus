// Attack lab 1 - tampered proposal. The members agree to "send 0.1 QOR to alice". A hacked dashboard or relay
// swaps the recipient for the attacker's address but keeps showing the honest title. (This is Bybit/Radiant:
// the screen and the signed bytes disagree.) No keys needed: it runs the checks the phone runs, against the
// live chain, and nothing is signed or broadcast.
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { fromBase64 } from "@cosmjs/encoding";
import {
  ChainSocket, fetchAccount, fetchMemberSet, buildProposal, proposalFingerprint, summaryFromBytes, describeIntent,
  checkWithChain, expectedScreens, chainScreens, compareScreens, finalBodyBytes, checkFinalBody, type Proposal,
} from "../packages/argus-core/src/index.ts";

const CHAIN_ID = "qorechain-diana";
const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const ALICE = "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm"; // member 1, the agreed recipient
const ATTACKER = "qor1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnxrkp9w"; // stand-in attacker address (20 bytes 0x00..0x13), not a member

const c = new ChainSocket();
const acc = await fetchAccount(c, TREASURY);
const ms = (await fetchMemberSet(c, TREASURY))!;
const make = (to: string): Proposal =>
  buildProposal({
    chainId: CHAIN_ID, treasury: TREASURY, multisig: acc.multisig!, accountNumber: acc.accountNumber, sequence: acc.sequence,
    messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: TREASURY, toAddress: to, amount: [{ denom: "uqor", amount: "100000" }] }).finish() }],
    memo: "pay alice", gas: 300_000n, classicalSigners: [0, 1], title: "Send 0.1 QOR to alice",
  });
const honest = make(ALICE);
const tampered = make(ATTACKER);
const english = (p: Proposal) => summaryFromBytes(fromBase64(p.bodyBytes), fromBase64(p.authInfoBytes)).messages.map(describeIntent).join("; ");
let caught = 0;

console.log("The hacked dashboard shows:", `"${tampered.title}" with the words`, proposalFingerprint(honest).words.join(" "));
console.log("\n1) The phone decodes the bytes it is asked to sign:");
console.log("   ", english(tampered));
const wordsDiffer = proposalFingerprint(tampered).words.join(" ") !== proposalFingerprint(honest).words.join(" ");
console.log(`   phone words: ${proposalFingerprint(tampered).words.join(" ")} -> ${wordsDiffer ? "DIFFERENT from the dashboard: STOP" : "same (PROBLEM)"}`);
if (wordsDiffer && english(tampered).includes(ATTACKER)) caught++;

console.log("\n2) Even if the phone's own decoder were tampered to show the honest text, the chain reads the real bytes:");
const lie = expectedScreens(CHAIN_ID, fromBase64(honest.bodyBytes), fromBase64(honest.authInfoBytes));
const truth = await chainScreens(c, fromBase64(tampered.bodyBytes), fromBase64(tampered.authInfoBytes));
const diffs = compareScreens(lie, truth);
diffs.slice(0, 3).forEach((d) => console.log("   ", d));
console.log(`   -> ${diffs.length ? `${diffs.length} line(s) differ: the phone refuses` : "no difference (PROBLEM)"}`);
if (diffs.length) caught++;
const honestCheck = await checkWithChain(c, CHAIN_ID, fromBase64(tampered.bodyBytes), fromBase64(tampered.authInfoBytes));
console.log(`   (an honest decoder agrees with the chain on the tampered bytes: ${honestCheck.ok}; it shows the attacker's address, see 1)`);

console.log("\n3) A hacked relay swaps the body after round 1 (fake signatures, attacker recipient):");
const fakeSigs = new Map([[0, new Uint8Array(4627)], [1, new Uint8Array(4627)]]);
const problems = checkFinalBody(honest, finalBodyBytes(tampered, ms.publicKeys.length, fakeSigs), ms.publicKeys, ms.threshold);
problems.forEach((p) => console.log("   ", p));
console.log(`   -> ${problems.length ? "the phone refuses round 2" : "accepted (PROBLEM)"}`);
if (problems.length) caught++;
c.close();

console.log(`\nResult: ${caught} of 3 tamper checks caught it.`);
process.exitCode = caught === 3 ? 0 : 1;
