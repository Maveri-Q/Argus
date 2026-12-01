// Step 22 (TESTNET): a second real person. A friend set up Argus Eye on their own phone and joined (their keys are
// only on their phone; this script never sees them). This makes a new 2-of-3 treasury: alice, carol and the friend.
//
// Why a new treasury: on QoreChain the post-quantum member set is tied to the classical multisig key, and that key
// fixes the account's address. So a new member means a new treasury (same as the lost-phone recovery, step 20).
//
//   npx tsx scripts/22-friend-treasury.ts setup <friend qor1…>
//       1. reads the friend's classical and ML-DSA-87 public keys from the chain (they must have joined first)
//       2. alice sends the new treasury 3 QOR (it does not exist on chain until it receives funds)
//       3. the new treasury registers its member set (classical bootstrap, alice + carol, as the chain requires)
//   npx tsx scripts/22-friend-treasury.ts sign <proposal id>
//       alice reviews the proposal exactly as a phone does (same reviewProposal) and signs round 1, then round 2
//       once it is ready. She refuses if any check fails. Run it again after the friend has signed.
// Each step is skipped when already done.
import { BinaryWriter } from "cosmjs-types/binary";
import { QueryAccountResponse } from "cosmjs-types/cosmos/auth/v1beta1/query";
import { BaseAccount } from "cosmjs-types/cosmos/auth/v1beta1/auth";
import { PubKey as Secp256k1PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { TxClient, directSignerFromPrivateKey } from "@qorechain/sdk";
import { MsgRegisterPQCMultisig } from "../packages/argus-core/src/proto/multisig.ts";
import { ALGORITHM_ML_DSA_87 } from "../packages/argus-core/src/multisig.ts";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { fetchPqKey } from "../packages/argus-core/src/join.ts";
import {
  ChainSocket, RelayClient, fetchMemberSet, fetchBalances, reviewProposal, approveRound1, approveRound2, type MemberKeys,
} from "../packages/argus-core/src/index.ts";
import { NET, loadMembersFile, loadMember, type LoadedMember } from "./lib/env.ts";
import { sendFromTreasury } from "./lib/multisig-tx.ts";

const RELAY = "https://argus-relay.argus-qday.workers.dev";
const [cmd, arg] = process.argv.slice(2);
const chain = new ChainSocket();
const relay = new RelayClient(RELAY);

async function classicalKeyOf(address: string): Promise<Uint8Array> {
  const r = await chain.abciQuery("/cosmos.auth.v1beta1.Query/Account", new BinaryWriter().uint32(10).string(address).finish());
  if (r.code !== 0) throw new Error(`${address} is not on chain yet: ${r.log}`);
  const any = QueryAccountResponse.decode(r.value).account!;
  const acc = BaseAccount.decode(any.value);
  if (acc.address !== address) throw new Error("the chain answered for a different address");
  if (acc.pubKey?.typeUrl !== "/cosmos.crypto.secp256k1.PubKey") throw new Error(`${address} has not signed anything yet (no public key on chain). The friend must register their keys first.`);
  return Secp256k1PubKey.decode(acc.pubKey.value).key;
}

const asPhone = (m: LoadedMember): MemberKeys => ({
  address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey,
  pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey,
});

try {
  const file = loadMembersFile();
  const alice = await loadMember(file.members.find((m) => m.name === "alice")!);
  const carol = await loadMember(file.members.find((m) => m.name === "carol")!);

  if (cmd === "setup") {
    const friend = arg;
    if (!/^qor1[0-9a-z]{38,}$/.test(friend ?? "")) throw new Error("usage: setup <friend qor1…>");
    const friendClassical = await classicalKeyOf(friend);
    const friendPq = await fetchPqKey(chain, friend);
    if (!friendPq) throw new Error("the friend has not registered an ML-DSA-87 key yet");

    const t = makeTreasuryKey([alice.classical.publicKey, carol.classical.publicKey, friendClassical], 2);
    const friendStub = { name: "friend (their own phone; public keys only)", classical: { address: friend, publicKey: friendClassical }, pqc: { publicKey: friendPq } } as unknown as LoadedMember;
    const members = [alice, carol, friendStub];
    console.log(`new treasury ${t.address}`);
    t.memberOrder.forEach((a, i) => console.log(`  member ${i + 1}: ${members.find((m) => m.classical.address === a)!.name} ${a}`));

    // 2. fund it
    const bal = BigInt((await fetchBalances(chain, t.address)).find((b) => b.denom === NET.denom)?.amount ?? "0");
    if (bal > 0n) console.log(`2. skip: the treasury already holds ${Number(bal) / 1e6} QOR`);
    else {
      const signer = await directSignerFromPrivateKey(alice.classical.privateKey, "qor");
      const c = await TxClient.connect({ rpcEndpoint: NET.rpc, signer, rest: NET.rest, pqcKeypair: alice.pqc });
      try {
        const r = await c.signAndBroadcast([{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: alice.classical.address, toAddress: t.address, amount: [{ denom: NET.denom, amount: "3000000" }] } }], "auto", "argus: fund the treasury with a friend");
        if (r.code !== 0) throw new Error(`fund: ${r.rawLog}`);
        console.log(`ok   2. alice sends the new treasury 3 QOR: ${r.transactionHash} (h ${r.height})`);
      } finally { c.disconnect(); }
      await new Promise((ok) => setTimeout(ok, 3000));
    }

    // 3. register the member set
    if (await fetchMemberSet(chain, t.address)) console.log("3. skip: the member set is already registered");
    else {
      const ordered = t.memberOrder.map((a) => members.find((m) => m.classical.address === a)!);
      const reg = MsgRegisterPQCMultisig.encode({
        sender: t.address, algorithmId: ALGORITHM_ML_DSA_87, threshold: 2,
        publicKeys: ordered.map((m) => m.pqc.publicKey), proofsOfPossession: ordered.map(() => new Uint8Array(0)),
      }).finish();
      const slots = [alice, carol].map((m) => t.memberOrder.indexOf(m.classical.address)).sort((a, b) => a - b);
      const r: any = await sendFromTreasury({
        treasury: t, members, classicalSigners: slots,
        messages: [{ typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCMultisig", value: reg }],
        memo: "argus: register the member set alice, carol and a friend",
      });
      if (r.simulated === false || r.code !== 0) throw new Error(`register: ${r.error ?? r.rawLog}`);
      console.log(`ok   3. the treasury registers its ML-DSA-87 member set (classical bootstrap, alice + carol): ${r.hash} (h ${r.height})`);
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    const ms = await fetchMemberSet(chain, t.address);
    if (!ms || !ms.members.includes(friend)) throw new Error("the member set on chain does not include the friend");
    console.log(`   member set on chain: ${ms.threshold} of ${ms.members.length}, version ${ms.version}, friend in`);
  } else if (cmd === "sign") {
    if (!/^[0-9a-f]{64}$/.test(arg ?? "")) throw new Error("usage: sign <proposal id>");
    const me = asPhone(alice);
    const r = await reviewProposal({ id: arg, relay, chain, chainId: NET.chainId, me });
    if (!r.ok) throw new Error("alice refuses: " + r.refusals.join(" "));
    console.log(`alice's review passed: ${r.english.join("; ")}`);
    if (!r.alreadySignedRound1) { await approveRound1(r, me, relay); console.log("alice signed round 1 (ML-DSA-87)"); }
    else console.log("alice already signed round 1");
    const r2 = await approveRound2(await reviewProposal({ id: arg, relay, chain, chainId: NET.chainId, me }), me, relay, chain);
    console.log(r2.done ? `alice signed round 2${r2.hash ? `; sent to the chain: ${r2.hash}` : ""}` : `round 2 not yet: ${r2.why}`);
  } else throw new Error("usage: setup <friend qor1…> | sign <proposal id>");
} finally {
  chain.close();
}
