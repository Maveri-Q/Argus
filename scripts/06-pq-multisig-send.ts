// Step 6 (TESTNET) - the Day-1 gate: a bank send FROM the treasury, approved by 2 of 3 members
// with ML-DSA-87 (PQCMultisigSignature extension) plus the classical 2-of-3 DIRECT multisig signature.
// Usage: tsx scripts/06-pq-multisig-send.ts [amountQOR] [toName]   (defaults: 1 alice)
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { sendFromTreasury } from "./lib/multisig-tx.ts";

const amountQor = Number(process.argv[2] ?? "1");
const toName = process.argv[3] ?? "alice";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const to = members.find((m) => m.name === toName);
if (!to) throw new Error(`unknown member ${toName}`);

const ms = (await (await fetch(`${NET.rest}/qorechain/pqc/v1/multisig/${treasury.address}`)).json()) as any;
if (!ms.found) throw new Error("member set not registered yet; run 05 first");

// Signers by treasury member order: 0 = alice, 2 = bob. Carol (1) does not sign.
const SIGNERS = [0, 2];
const names = SIGNERS.map((i) => members.find((m) => m.classical.address === treasury.memberOrder[i])!.name);
console.log(`send ${amountQor} QOR treasury -> ${toName}, approved by ${names.join(" + ")} (PQ + classical)`);

const value = MsgSend.encode({
  fromAddress: treasury.address,
  toAddress: to.classical.address,
  amount: [{ denom: NET.denom, amount: String(Math.round(amountQor * 1_000_000)) }],
}).finish();

const res = await sendFromTreasury({
  treasury,
  members,
  messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value }],
  memo: "argus: first 2-of-3 ML-DSA-87 multisig send",
  pqSigners: SIGNERS,
  classicalSigners: SIGNERS,
});
console.log(JSON.stringify(res, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
