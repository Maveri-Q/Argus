// Step 3 (TESTNET): alice registers her own ML-DSA-87 key, then passes test QOR to bob, carol
// and the treasury in one hybrid (secp256k1 + ML-DSA-87) transaction.
// Safe to re-run: registration is skipped if already done, and only empty accounts get funds.
import { TxClient, directSignerFromPrivateKey, ensurePqcRegistered } from "@qorechain/sdk";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";

const AMOUNTS_QOR: Record<string, number> = { bob: 15, carol: 15, treasury: 30 };

async function uqor(addr: string): Promise<bigint> {
  const r = await fetch(`${NET.rest}/cosmos/bank/v1beta1/balances/${addr}/by_denom?denom=${NET.denom}`);
  if (!r.ok) throw new Error(`balance query failed: HTTP ${r.status}`);
  const j = (await r.json()) as { balance?: { amount: string } };
  return BigInt(j.balance?.amount ?? "0");
}

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const byName = Object.fromEntries(members.map((m) => [m.name, m]));
const alice = byName.alice;
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);

const signer = await directSignerFromPrivateKey(alice.classical.privateKey, "qor");

// 1. Register alice's PQC key (classical-signed bootstrap, with proof of possession).
console.log(`alice ${alice.classical.address}: ${Number(await uqor(alice.classical.address)) / 1e6} QOR`);
const classicalClient = await TxClient.connect({ rpcEndpoint: NET.rpc, signer, rest: NET.rest });
const reg = await ensurePqcRegistered(classicalClient, {
  pqcKeypair: alice.pqc,
  ecdsaPubkey: alice.classical.publicKey,
  rest: NET.rest,
  chainId: NET.chainId,
});
classicalClient.disconnect();
if (reg.alreadyRegistered) {
  console.log(`1. alice's PQC key already registered (matches: ${reg.keyVerified})`);
} else {
  console.log(`1. registered alice's PQC key: tx ${reg.txHash} (code ${reg.result?.code})`);
  if (reg.result?.code !== 0) throw new Error(`registration failed: ${reg.result?.rawLog}`);
}

// 2. Fund the others, hybrid-signed (the chain checks alice's ML-DSA-87 signature too).
const targets = [
  { name: "bob", address: byName.bob.classical.address },
  { name: "carol", address: byName.carol.classical.address },
  { name: "treasury", address: treasury.address },
];
const messages = [];
for (const t of targets) {
  const have = await uqor(t.address);
  if (have > 0n) {
    console.log(`   ${t.name} already has ${Number(have) / 1e6} QOR, skipping`);
    continue;
  }
  messages.push({
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: {
      fromAddress: alice.classical.address,
      toAddress: t.address,
      amount: [{ denom: NET.denom, amount: String(AMOUNTS_QOR[t.name] * 1_000_000) }],
    },
  });
  console.log(`   will send ${AMOUNTS_QOR[t.name]} QOR to ${t.name} ${t.address}`);
}

if (messages.length > 0) {
  const hybridClient = await TxClient.connect({
    rpcEndpoint: NET.rpc,
    signer,
    rest: NET.rest,
    pqcKeypair: alice.pqc,
  });
  const res = await hybridClient.signAndBroadcast(messages, "auto", "argus: fund members");
  hybridClient.disconnect();
  console.log(`2. funding tx ${res.transactionHash} (code ${res.code}, height ${res.height}, gas ${res.gasUsed})`);
  if (res.code !== 0) throw new Error(`funding failed: ${res.rawLog}`);
} else {
  console.log("2. nothing to fund");
}
