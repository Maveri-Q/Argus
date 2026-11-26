// Step 1: make 3 TESTNET member keys and the 2-of-3 treasury address.
// Writes secrets/members.json (gitignored). Never overwrites an existing file.
// Prints only public data (addresses).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { generateMnemonic } from "@qorechain/sdk";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, SECRETS_DIR, MEMBERS_FILE, loadMembersFile, loadMember, type MembersFile } from "./lib/env.ts";

const THRESHOLD = 2;
const NAMES = ["alice", "bob", "carol"];

if (!existsSync(MEMBERS_FILE)) {
  mkdirSync(SECRETS_DIR, { recursive: true });
  const file: MembersFile = {
    network: NET.chainId,
    threshold: THRESHOLD,
    members: NAMES.map((name) => ({ name, mnemonic: generateMnemonic(256) })),
  };
  writeFileSync(MEMBERS_FILE, JSON.stringify(file, null, 2), { mode: 0o600 });
  console.log("Created secrets/members.json (TESTNET ONLY, gitignored).\n");
} else {
  console.log("secrets/members.json already exists, reusing it.\n");
}

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(
  members.map((m) => m.classical.publicKey),
  file.threshold,
);

console.log(`Network: ${NET.chainId}`);
console.log("Members:");
for (const m of members) {
  const idx = treasury.memberOrder.indexOf(m.classical.address);
  console.log(`  [${idx}] ${m.name.padEnd(6)} ${m.classical.address}  (ML-DSA-87 pubkey ${m.pqc.publicKey.length} bytes)`);
}
console.log(`\nTreasury (${treasury.threshold}-of-${members.length}):`);
console.log(`  qor1: ${treasury.address}`);
console.log(`  EVM:  ${treasury.evmAddress}`);
