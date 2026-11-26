// Attack lab 1 - "Q-Day" (TESTNET): an attacker holds every classical secp256k1 key of the treasury
// and sends a valid 2-of-3 classical multisig tx with NO post-quantum signatures.
// Expected: the chain refuses it. A CheckTx refusal charges no fee.
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { buildMultisigTx, simulate, broadcastAndWait } from "./lib/multisig-tx.ts";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const attacker = "qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj"; // bob's address stands in for "attacker wallet"

const value = MsgSend.encode({
  fromAddress: treasury.address,
  toAddress: attacker,
  amount: [{ denom: NET.denom, amount: "5000000" }],
}).finish();

const built = await buildMultisigTx({
  treasury,
  members,
  messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value }],
  memo: "argus attack-lab: classical-only (Q-Day)",
  gas: 400_000n,
  classicalSigners: [0, 1, 2], // every classical key - still no PQ signature
});

const sim = await simulate(built.txBytes);
console.log("simulate:", sim.ok ? `ACCEPTED (gas ${sim.gasUsed})` : `REFUSED - ${sim.error}`);
const res = await broadcastAndWait(built.txBytes);
console.log("broadcast:", res.code === 0 ? `ACCEPTED ${res.hash}  <-- PROBLEM` : `REFUSED code ${res.code} - ${res.rawLog}`);
console.log("tx hash (not on chain if refused):", res.hash);
process.exitCode = res.code === 0 ? 1 : 0;
