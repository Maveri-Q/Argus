// Step 23 (TESTNET): a new treasury with no script in the middle. This file only stands in for the members' phones:
// every call is the one Argus Eye makes (apps/eye/src/NewTreasury.tsx), from packages/argus-core/src/setup.ts.
// The organiser's side is the dashboard's "New treasury" page.
//
//   RELAY=<url> npx tsx scripts/23-new-treasury.ts join  <invite id> <member name>   "Add me" on the invite
//   RELAY=<url> npx tsx scripts/23-new-treasury.ts fund  <invite id> <member name>   "Send 0.50 QOR from my account"
//   RELAY=<url> npx tsx scripts/23-new-treasury.ts start <invite id> <member name>   "Start the setup"
//   RELAY=<url> npx tsx scripts/23-new-treasury.ts sign  <setup id>  <member name>   "Sign the setup"
// Member keys load from secrets/ inside this script and are never printed.
import {
  ChainSocket, RelayClient, fetchMemberOnChain, planTreasury, fetchBaseAccount, buildSetupProposal, reviewSetup, approveSetup,
  fundTreasury, signRoomJoin, type MemberKeys,
} from "../packages/argus-core/src/index.ts";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { NET, SECRETS_DIR, loadMembersFile, loadMember } from "./lib/env.ts";

const [cmd, id, name] = process.argv.slice(2);
const relay = new RelayClient(process.env.RELAY ?? "http://localhost:8787");
const chain = new ChainSocket();
try {
  const file = loadMembersFile();
  const daveFile = join(SECRETS_DIR, "dave.json");
  const entry = name === "dave" && existsSync(daveFile) ? JSON.parse(readFileSync(daveFile, "utf8")) : file.members.find((m) => m.name === name);
  if (!entry || !id) throw new Error("usage: join|fund|start <invite id> <member> | sign <setup id> <member>");
  const m = await loadMember(entry);
  const me: MemberKeys = { address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey, pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey };

  // What every phone does before it acts on an invite: rebuild the treasury from the chain and compare.
  const checkedPlan = async () => {
    const room = await relay.room(id);
    if (!room.plan) throw new Error("the organiser has not closed the list yet");
    const members = await Promise.all(room.plan.members.map((a) => fetchMemberOnChain(chain, a)));
    const plan = planTreasury(members, room.plan.threshold);
    if (!plan.key) throw new Error(plan.problems.join(" "));
    if (plan.key.address !== room.plan.treasury) throw new Error("the relay's address does not match the chain");
    if (!room.plan.members.includes(me.address)) throw new Error(`${name} is not a member`);
    return { room, members };
  };

  if (cmd === "join") {
    const r = await relay.joinRoom(id, me.address, signRoomJoin(NET.chainId, id, me));
    console.log(`${name} is on the invite. Members so far: ${r.members.length}`);
  } else if (cmd === "fund") {
    const { room } = await checkedPlan();
    const hash = await fundTreasury(chain, NET.chainId, me, room.plan!.treasury, 500_000n);
    console.log(`${name} sent 0.5 QOR to ${room.plan!.treasury}: ${hash}`);
  } else if (cmd === "start") {
    const { room, members } = await checkedPlan();
    const plan = room.plan!;
    const acc = await fetchBaseAccount(chain, plan.treasury);
    if (!acc) throw new Error("the treasury has no QOR yet");
    const order = [me.address, ...room.members.filter((a) => a !== me.address)];
    const signers = order.slice(0, plan.threshold).map((a) => plan.members.indexOf(a));
    const p = buildSetupProposal({ chainId: NET.chainId, members, threshold: plan.threshold, accountNumber: acc.accountNumber, sequence: acc.sequence, signers });
    console.log(`setup ${(await relay.createSetup(p)).id}`);
  } else if (cmd === "sign") {
    const r = await reviewSetup({ id, relay, chain, chainId: NET.chainId, me });
    if (r.done) console.log("already done: the member set is on chain");
    else if (!r.ok) throw new Error(`${name} refuses: ${r.refusals.join(" ")}`);
    else {
      console.log(`${name}'s review passed. Words: ${r.fingerprint.words.join(" ")}`);
      const out = await approveSetup(r, me, relay, chain);
      console.log(out.hash ? `all signatures in; on chain: ${out.hash}` : `${name} signed; waiting for ${out.waiting} more`);
    }
  } else throw new Error("unknown command");
} finally {
  chain.close();
}
