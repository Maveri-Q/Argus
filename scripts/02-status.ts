// Read-only: balances, PQC key status and multisig member set for our testnet addresses.
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";

async function getJson(path: string): Promise<any> {
  const res = await fetch(NET.rest + path);
  if (!res.ok) return { _error: `HTTP ${res.status}` };
  return res.json();
}

async function qorBalance(addr: string): Promise<string> {
  const b = await getJson(`/cosmos/bank/v1beta1/balances/${addr}`);
  if (b._error) return b._error;
  const coins = (b.balances ?? []) as { denom: string; amount: string }[];
  if (coins.length === 0) return "0 QOR";
  return coins
    .map((c) => (c.denom === NET.denom ? `${Number(c.amount) / 1e6} QOR` : `${c.amount} ${c.denom}`))
    .join(", ");
}

async function pqcKey(addr: string): Promise<string> {
  const r = await getJson(`/qorechain/pqc/v1/account/${addr}`);
  if (r._error) return r._error;
  if (!r.found) return "no PQC key";
  return `PQC key registered (proof: ${r.account?.possession_proven ?? "?"})`;
}

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);

console.log(`Network ${NET.chainId}\n`);
for (const m of members) {
  console.log(`${m.name.padEnd(6)} ${m.classical.address}`);
  console.log(`       ${await qorBalance(m.classical.address)} | ${await pqcKey(m.classical.address)}`);
}
console.log(`\ntreasury ${treasury.address}  (${treasury.evmAddress})`);
console.log(`       ${await qorBalance(treasury.address)}`);
const ms = await getJson(`/qorechain/pqc/v1/multisig/${treasury.address}`);
console.log(
  `       member set: ${ms._error ?? (ms.found ? `registered, ${ms.multisig.threshold}-of-${ms.multisig.members.length}, v${ms.multisig.version}` : "not registered")}`,
);
