// Attack lab 5 - member swap (TESTNET): change the post-quantum member set without enough PQ signatures.
// (a) Q-Day takeover: the attacker holds every classical key and re-registers the member set, with NO PQ
//     signature. If the chain allowed this, a quantum attacker could replace all PQ keys with their own.
// (b) Inside job: one member's PQ signature only (1 of 2).
// Safety: the message re-registers the SAME keys and threshold, so even an accepted tx would change nothing.
// Argus's risk engine flags the message CRITICAL either way (checked below).
import { MsgRegisterPQCMultisig } from "../packages/argus-core/src/proto/multisig.ts";
import { ALGORITHM_ML_DSA_87 } from "../packages/argus-core/src/multisig.ts";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { summaryFromBytes, assessRisk } from "../packages/argus-core/src/index.ts";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { buildMultisigTx } from "./lib/multisig-tx.ts";
import { expectRefused } from "./lib/attack.ts";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const ordered = treasury.memberOrder.map((addr) => members.find((m) => m.classical.address === addr)!);
const value = MsgRegisterPQCMultisig.encode({
  sender: treasury.address,
  algorithmId: ALGORITHM_ML_DSA_87,
  threshold: treasury.threshold,
  publicKeys: ordered.map((m) => m.pqc.publicKey),
  proofsOfPossession: ordered.map(() => new Uint8Array(0)),
}).finish();
const messages = [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCMultisig", value }];

const body = TxBody.encode(TxBody.fromPartial({ messages })).finish();
const flags = assessRisk(summaryFromBytes(body, AuthInfo.encode(AuthInfo.fromPartial({})).finish()), treasury.address);
console.log("Argus risk engine:", flags.map((f) => `${f.level} ${f.title}`).join("; "));

const before = await (await fetch(`${NET.rest}/qorechain/pqc/v1/multisig/${treasury.address}`)).json() as any;
console.log(`member set before: ${before.multisig.threshold} of ${before.multisig.public_keys.length}, version ${before.multisig.version}`);

const a = await buildMultisigTx({ treasury, members, gas: 600_000n, messages, memo: "argus attack-lab: member swap, classical only", classicalSigners: [0, 1, 2] });
await expectRefused("member swap, no PQ (Q-Day)", a.txBytes);
const b = await buildMultisigTx({ treasury, members, gas: 600_000n, messages, memo: "argus attack-lab: member swap, 1 of 2 PQ", pqSigners: [0], classicalSigners: [0, 1] });
await expectRefused("member swap, 1 of 2 PQ", b.txBytes);

const after = await (await fetch(`${NET.rest}/qorechain/pqc/v1/multisig/${treasury.address}`)).json() as any;
console.log(`member set after:  ${after.multisig.threshold} of ${after.multisig.public_keys.length}, version ${after.multisig.version}`);
