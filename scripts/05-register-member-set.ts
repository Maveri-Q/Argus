// Step 5 (TESTNET): the treasury registers its post-quantum member set (MsgRegisterPQCMultisig).
// The bootstrap: signed by 2 of 3 classical members only (no PQ extension), as the chain expects.
import { MsgRegisterPQCMultisig } from "../packages/argus-core/src/proto/multisig.ts";
import { ALGORITHM_ML_DSA_87 } from "../packages/argus-core/src/multisig.ts";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { sendFromTreasury } from "./lib/multisig-tx.ts";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);

const existing = (await (await fetch(`${NET.rest}/qorechain/pqc/v1/multisig/${treasury.address}`)).json()) as any;
if (existing.found) {
  console.log(`member set already registered: ${existing.multisig.threshold}-of-${existing.multisig.members.length}, v${existing.multisig.version}`);
  process.exit(0);
}

// Member keys in the classical multisig's member order. All were registered with a proof, so no new proofs.
const ordered = treasury.memberOrder.map((addr) => members.find((m) => m.classical.address === addr)!);
const msg = MsgRegisterPQCMultisig.encode({
  sender: treasury.address,
  algorithmId: ALGORITHM_ML_DSA_87,
  threshold: treasury.threshold,
  publicKeys: ordered.map((m) => m.pqc.publicKey),
  proofsOfPossession: ordered.map(() => new Uint8Array(0)),
}).finish();

console.log(`treasury ${treasury.address}`);
ordered.forEach((m, i) => console.log(`  member ${i}: ${m.name} ${m.classical.address}`));

const res = await sendFromTreasury({
  treasury,
  members,
  messages: [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCMultisig", value: msg }],
  memo: "argus: register PQ member set",
  classicalSigners: [0, 1],
});
console.log(JSON.stringify(res, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
