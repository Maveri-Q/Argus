// Step 20 (TESTNET): lost-phone recovery. bob lost his phone. alice and carol replace him with dave and carry on.
//
// Why a new treasury and not a swap: on QoreChain the post-quantum member set is tied to the classical multisig
// key. Member i of the PQ set must be classical member i's own account, and each member's ML-DSA-87 key is read
// from that account (x/pqc/types/multisig.go, error 328 ErrMultisigMembersMismatch). The classical multisig key
// of an account cannot change. So "replace bob" means: make a new 2-of-3 treasury (alice, carol, dave), register
// its member set, and move everything to it, with 2 of the old members approving each step.
//
// bob's secret is NEVER loaded. The old treasury's member keys are read from the chain; bob is a public-only stub.
//
//   1. old treasury (alice + carol): vault.transferOwnership(new treasury)   [Ownable2Step: pending until accepted]
//   2. old treasury (alice + carol): send its QOR to the new treasury, keeping 0.5 QOR for fees
//   3. new treasury (carol + dave, classical bootstrap): register its ML-DSA-87 member set
//   4. new treasury (carol + dave, 2 ML-DSA-87 signatures): vault.acceptOwnership()
//   5. new treasury (carol + dave): pay 0.1 QOR to dave, with an Intent Lock memo. Business as usual.
// Each step is skipped when it is already done. Run: npx tsx scripts/20-recover-lost-phone.ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crossvm, qorechainRegistry } from "@qorechain/sdk";
import { qorechainTestnet } from "@qorechain/evm";
import { createPublicClient, encodeFunctionData, http, type Hex } from "viem";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { MsgRegisterPQCMultisig } from "../packages/argus-core/src/proto/multisig.ts";
import { ALGORITHM_ML_DSA_87 } from "../packages/argus-core/src/multisig.ts";
import { makeTreasuryKey, type TreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { ChainSocket, fetchAccount, fetchMemberSet, fetchBalances, decodeMessage, intentSentence, intentMemo } from "../packages/argus-core/src/index.ts";
import { NET, SECRETS_DIR, loadMembersFile, loadMember, type LoadedMember } from "./lib/env.ts";
import { sendFromTreasury } from "./lib/multisig-tx.ts";

const OLD = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const KEEP_UQOR = 500_000n;
const { abi } = JSON.parse(readFileSync(join(process.cwd(), "contracts", "out", "ArgusVault.json"), "utf8"));
const vault = JSON.parse(readFileSync(join(process.cwd(), "docs", "deployments.json"), "utf8")).ArgusVault.address as Hex;
const pub = createPublicClient({ chain: qorechainTestnet as any, transport: http(NET.evmRpc) });
const read = (fn: string) => pub.readContract({ address: vault, abi, functionName: fn }) as Promise<string>;
const chain = new ChainSocket();
const done: string[] = [];
const log = (label: string, r: any) => {
  const ok = r.simulated !== false && r.code === 0;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}: ${ok ? `${r.hash} (h ${r.height}, gas ${r.gas}, fee ${r.fee})` : r.error ?? r.rawLog}`);
  if (!ok) throw new Error(`${label} failed`);
  done.push(`${label}: ${r.hash} (h ${r.height})`);
};
const crossVm = (sender: string, data: Hex) =>
  qorechainRegistry().encodeAsAny(crossvm.crossVmCall({ sender, sourceVm: "cosmwasm", targetVm: "evm", targetContract: vault.toLowerCase(), payload: Buffer.from(data.slice(2), "hex"), funds: [] }));
const slotsOf = (t: TreasuryKey, ...who: LoadedMember[]) => who.map((m) => t.memberOrder.indexOf(m.classical.address)).sort((a, b) => a - b);

try {
  // Who is here: alice, carol, dave. Not bob.
  const file = loadMembersFile();
  const alice = await loadMember(file.members.find((m) => m.name === "alice")!);
  const carol = await loadMember(file.members.find((m) => m.name === "carol")!);
  const daveFile = join(SECRETS_DIR, "dave.json");
  if (!existsSync(daveFile)) throw new Error("no secrets/dave.json: run `npx tsx scripts/19-join.ts dave` first");
  const dave = await loadMember(JSON.parse(readFileSync(daveFile, "utf8")));

  // The old treasury, rebuilt from the chain's own member keys (no bob secret needed).
  const oldAcc = await fetchAccount(chain, OLD);
  const oldT = makeTreasuryKey(oldAcc.memberClassicalKeys, 2);
  if (oldT.address !== OLD) throw new Error("rebuilt old treasury key does not match its address");
  const bobAddr = oldT.memberOrder.find((a) => a !== alice.classical.address && a !== carol.classical.address)!;
  const bobStub = { name: "bob (lost phone, public key only)", classical: { address: bobAddr }, pqc: {} } as unknown as LoadedMember;
  const oldMembers = [alice, carol, bobStub];

  const newT = makeTreasuryKey([alice, carol, dave].map((m) => m.classical.publicKey), 2);
  const newMembers = [alice, carol, dave];
  console.log(`old treasury ${OLD} (bob = ${bobAddr}, lost)`);
  console.log(`new treasury ${newT.address} / ${newT.evmAddress}`);
  newT.memberOrder.forEach((a, i) => console.log(`  new member ${i + 1}: ${newMembers.find((m) => m.classical.address === a)!.name} ${a}`));
  const oldAC = slotsOf(oldT, alice, carol);
  const newCD = slotsOf(newT, carol, dave);

  // 1. start the vault handover (pending until the new treasury accepts)
  const owner = (await read("owner")).toLowerCase();
  const pending = (await read("pendingOwner")).toLowerCase();
  if (owner === newT.evmAddress) console.log("1. skip: the new treasury already owns the vault");
  else if (pending === newT.evmAddress) console.log("1. skip: the handover is already pending");
  else {
    if (owner !== oldT.evmAddress) throw new Error(`vault owner is ${owner}, not the old treasury`);
    log("1. old treasury starts the vault handover (transferOwnership, alice + carol)", await sendFromTreasury({
      treasury: oldT, members: oldMembers, pqSigners: oldAC, classicalSigners: oldAC,
      messages: [crossVm(OLD, encodeFunctionData({ abi, functionName: "transferOwnership", args: [newT.evmAddress as Hex] }))],
      memo: "argus recovery: hand the vault to the new treasury (alice, carol, dave). bob's phone was lost.",
    }));
  }

  // 2. move the funds
  const oldBal = BigInt((await fetchBalances(chain, OLD)).find((b) => b.denom === NET.denom)?.amount ?? "0");
  const move = oldBal - KEEP_UQOR;
  if (move < 1_000_000n) console.log(`2. skip: the old treasury holds only ${Number(oldBal) / 1e6} QOR`);
  else {
    const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: OLD, toAddress: newT.address, amount: [{ denom: NET.denom, amount: String(move) }] }).finish() };
    const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], OLD)!;
    log(`2. old treasury moves ${Number(move) / 1e6} QOR to the new treasury (alice + carol)`, await sendFromTreasury({
      treasury: oldT, members: oldMembers, pqSigners: oldAC, classicalSigners: oldAC, messages: [msg],
      memo: intentMemo({ proposer: oldAC[0], sentence, label: "new treasury (alice, carol, dave)", reason: "bob lost his phone" }),
    }));
  }

  // 3. register the new member set
  if (await fetchMemberSet(chain, newT.address)) console.log("3. skip: the new member set is already registered");
  else {
    const ordered = newT.memberOrder.map((a) => newMembers.find((m) => m.classical.address === a)!);
    const reg = MsgRegisterPQCMultisig.encode({
      sender: newT.address, algorithmId: ALGORITHM_ML_DSA_87, threshold: 2,
      publicKeys: ordered.map((m) => m.pqc.publicKey), proofsOfPossession: ordered.map(() => new Uint8Array(0)),
    }).finish();
    log("3. new treasury registers its ML-DSA-87 member set (classical bootstrap, carol + dave)", await sendFromTreasury({
      treasury: newT, members: newMembers, classicalSigners: newCD,
      messages: [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCMultisig", value: reg }],
      memo: "argus recovery: register the member set alice, carol, dave",
    }));
    await new Promise((ok) => setTimeout(ok, 3000));
  }
  const ms = await fetchMemberSet(chain, newT.address);
  if (!ms || ms.members.includes(bobAddr) || !ms.members.includes(dave.classical.address)) throw new Error("new member set is wrong");
  console.log(`   new member set on chain: ${ms.threshold} of ${ms.members.length}, version ${ms.version}, dave in, bob out`);

  // 4. accept the vault
  if ((await read("owner")).toLowerCase() === newT.evmAddress) console.log("4. skip: the new treasury already owns the vault");
  else log("4. new treasury accepts the vault (acceptOwnership, carol + dave, 2 ML-DSA-87 signatures)", await sendFromTreasury({
    treasury: newT, members: newMembers, pqSigners: newCD, classicalSigners: newCD,
    messages: [crossVm(newT.address, encodeFunctionData({ abi, functionName: "acceptOwnership", args: [] }))],
    memo: "argus recovery: the new treasury takes the vault",
  }));
  console.log(`   vault owner now ${await read("owner")} (new treasury ${newT.evmAddress})`);

  // 5. business as usual
  const pay = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: newT.address, toAddress: dave.classical.address, amount: [{ denom: NET.denom, amount: "100000" }] }).finish() };
  const s5 = intentSentence([decodeMessage(pay.typeUrl, pay.value)], newT.address)!;
  if (process.argv.includes("--skip-payment")) console.log("5. skipped (--skip-payment)");
  else log("5. new treasury pays dave 0.1 QOR (carol + dave, Intent Lock memo)", await sendFromTreasury({
    treasury: newT, members: newMembers, pqSigners: newCD, classicalSigners: newCD, messages: [pay],
    memo: intentMemo({ proposer: newCD[0], sentence: s5, label: "dave", reason: "first payment after the recovery" }),
  }));

  console.log("\nrecorded:\n" + done.map((d) => "  " + d).join("\n"));
} finally {
  chain.close();
}
