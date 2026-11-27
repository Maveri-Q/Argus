// Step 8 (TESTNET): the treasury administers its EVM vault through MsgCrossVMCall.
// The call runs in the EVM as msg.sender = the treasury's 20-byte address, so onlyOwner passes,
// and it needs 2-of-3 ML-DSA-87 member signatures like any other treasury transaction.
// Usage: tsx scripts/08-treasury-admin-call.ts [note]
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crossvm, qorechainRegistry } from "@qorechain/sdk";
import { qorechainTestnet } from "@qorechain/evm";
import { createPublicClient, encodeFunctionData, http, type Hex } from "viem";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { sendFromTreasury } from "./lib/multisig-tx.ts";

const note = process.argv[2] ?? "set by a 2-of-3 ML-DSA-87 multisig via MsgCrossVMCall";
const { abi } = JSON.parse(readFileSync(join(process.cwd(), "contracts", "out", "ArgusVault.json"), "utf8"));
const vault = JSON.parse(readFileSync(join(process.cwd(), "docs", "deployments.json"), "utf8")).ArgusVault.address as Hex;

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const pub = createPublicClient({ chain: qorechainTestnet as any, transport: http(NET.evmRpc) });
const read = (functionName: string) => pub.readContract({ address: vault, abi, functionName });

console.log(`vault ${vault}, owner ${await read("owner")}`);
console.log(`before: note = ${JSON.stringify(await read("note"))}`);

// Control: the same call from someone who is not the owner must revert.
const data = encodeFunctionData({ abi, functionName: "setNote", args: [note] });
try {
  await pub.call({ to: vault, data, account: "0x145c8e1a3c851721f7FC1F42B74dEF7C4Ae5ae3a" });
  console.log("control: non-owner call did NOT revert  <-- PROBLEM");
} catch (e: any) {
  console.log(`control: non-owner call reverts (${(e.shortMessage ?? e.message).split("\n")[0]})`);
}

const registry = qorechainRegistry();
const msg = registry.encodeAsAny(
  crossvm.crossVmCall({
    sender: treasury.address,
    // Ignored by the chain (it derives the real origin lane), but ValidateBasic still requires a
    // VM other than the target, as the CLI's own example does (x/crossvm/types/msgs.go).
    sourceVm: "cosmwasm",
    targetVm: "evm",
    targetContract: vault.toLowerCase(),
    payload: Buffer.from(data.slice(2), "hex"),
    funds: [],
  }),
);

const res = await sendFromTreasury({
  treasury,
  members,
  messages: [msg],
  memo: "argus: treasury admin call into its EVM vault",
  pqSigners: [0, 1], // alice + carol this time
  classicalSigners: [0, 1],
});
console.log(JSON.stringify(res, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
console.log(`after:  note = ${JSON.stringify(await read("note"))}`);
