// Attack lab 3 - below threshold (TESTNET): the treasury needs 2 of 3 post-quantum signatures.
// Send a tx with only ONE ML-DSA-87 signature (plus a full classical 2-of-3). Expected: refused.
// Harmless if it were accepted: it sends 1 uqor from the treasury to itself.
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { buildMultisigTx } from "./lib/multisig-tx.ts";
import { expectRefused } from "./lib/attack.ts";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const value = MsgSend.encode({ fromAddress: treasury.address, toAddress: treasury.address, amount: [{ denom: NET.denom, amount: "1" }] }).finish();
const built = await buildMultisigTx({
  treasury, members, gas: 400_000n,
  messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value }],
  memo: "argus attack-lab: 1 of 2 PQ signatures",
  pqSigners: [0], // one post-quantum signature; the member set needs 2
  classicalSigners: [0, 1],
});
await expectRefused("below threshold", built.txBytes);
