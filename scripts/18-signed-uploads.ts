// Step 18 (TESTNET, read-only): signed uploads for sealed proposals, against the real chain.
// The relay cannot read a sealed proposal. So each signature upload carries the member's ML-DSA-87 signature over
// (proposal id + envelope hash + round + slot + signature hash). The relay checks it against the member keys on chain.
//
//   1. alice makes a sealed payment proposal (sealed to every member's ML-KEM key on chain).
//   2. alice's and carol's phones open it and sign round 1 through the normal phone code: the relay accepts both.
//   3. Attacks on the relay (all must be refused with 403, none may change the proposal):
//      (a) an upload with no upload signature,
//      (b) an outsider signs the upload with their own ML-DSA-87 key,
//      (c) bob's real upload signature, replayed with different signature bytes,
//      (d) a real member's upload signature, replayed onto another member's slot.
//   4. Round 2 from both phones is accepted. Nothing is broadcast.
// Run: npx tsx scripts/18-signed-uploads.ts
import { serve } from "@hono/node-server";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { toBase64 } from "@cosmjs/encoding";
import { generatePqcKeypair } from "@qorechain/sdk";
import { deriveSealKeys } from "@qorechain/qoreseal";
import {
  makeTreasuryKey, ChainSocket, fetchAccount, fetchMemberSet, RelayClient, buildProposal, decodeMessage, intentSentence, intentMemo,
  reviewProposal, approveRound1, approveRound2, sealForMembers, signUpload, type MemberKeys,
} from "../packages/argus-core/src/index.ts";
import { createApp, type Store } from "../apps/relay/src/app.ts";
import { liveChain } from "../apps/relay/src/chain.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";

const mem = new Map<string, string>();
const store: Store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
const server = serve({ fetch: createApp({ store, chain: liveChain() }).fetch, port: 8799 });
const base = "http://localhost:8799";
const relay = new RelayClient(base);
const chain = new ChainSocket();
let fails = 0;
const check = (label: string, cond: boolean, detail?: unknown) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${cond || detail === undefined ? "" : "  " + JSON.stringify(detail)}`);
  if (!cond) fails++;
};

try {
  const file = loadMembersFile();
  const members = await Promise.all(file.members.map(loadMember));
  const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
  const phone = (name: string): MemberKeys => {
    const m = members.find((x) => x.name === name)!;
    return { address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey, pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey, sealKeys: deriveSealKeys({ mnemonic: m.mnemonic, index: 0 }) };
  };
  const alice = phone("alice"), carol = phone("carol"), bob = phone("bob");
  const acc = await fetchAccount(chain, treasury.address);
  const ms = (await fetchMemberSet(chain, treasury.address))!;
  const slotOf = (k: MemberKeys) => acc.memberClassicalKeys.findIndex((x) => toBase64(x) === toBase64(k.classicalPublicKey));
  const A = slotOf(alice), B = slotOf(bob), C = slotOf(carol);

  // Members' public recipient cards are on the public relay. Copy them here; this relay checks each against the chain.
  const live = new RelayClient("https://argus-relay.argus-qday.workers.dev");
  for (const a of ms.members) {
    const { card } = await live.card(a);
    const st = await fetch(`${base}/cards/${a}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ card }) }).then((r) => r.status);
    if (st !== 200) throw new Error(`could not copy the card for ${a}: ${st}`);
  }

  // 1. alice's sealed proposal
  const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: alice.address, amount: [{ denom: "uqor", amount: "100000" }] }).finish() };
  const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], treasury.address)!;
  const p = buildProposal({
    chainId: NET.chainId, treasury: treasury.address, multisig: treasury.pubkey, accountNumber: acc.accountNumber, sequence: acc.sequence,
    messages: [msg], memo: intentMemo({ proposer: A, sentence, reason: "signed upload test" }), gas: 350_000n, classicalSigners: [A, C],
  });
  const sp = await sealForMembers(p, ms, relay, chain);
  const { id } = await relay.createSealed(sp);
  check("relay stored the sealed proposal (it cannot read it)", (await relay.get(id)).sealed?.id === id);

  const raw = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status);
  const pqUpload = (slot: number, sig: Uint8Array, auth?: Uint8Array) => raw(`/proposals/${id}/pq`, { slot, signature: toBase64(sig), ...(auth ? { auth: toBase64(auth) } : {}) });

  // 2. the real phones
  const review = (me: MemberKeys) => reviewProposal({ id, relay, chain, chainId: NET.chainId, me });
  const ra = await review(alice);
  check("alice's phone opens it and all checks pass", ra.ok, ra.refusals);
  await approveRound1(ra, alice, relay);
  check("relay accepted alice's signed upload", String(A) in ((await relay.get(id)).pq ?? {}));

  // 3. attacks, before carol signs (so the round is still open)
  const { signRound1 } = await import("../packages/argus-core/src/proposal.ts");
  const bobSig = signRound1(p, bob.pqSecretKey);
  check("(a) upload with no upload signature: refused", (await pqUpload(B, bobSig)) === 403);
  const outsider = generatePqcKeypair();
  check("(b) outsider signs the upload with their own key: refused", (await pqUpload(B, bobSig, signUpload(sp, "pq", B, bobSig, outsider.secretKey))) === 403);
  const bobAuth = signUpload(sp, "pq", B, bobSig, bob.pqSecretKey);
  const other = new Uint8Array(bobSig); other[0] ^= 1;
  check("(c) bob's upload signature reused for different signature bytes: refused", (await pqUpload(B, other, bobAuth)) === 403);
  check("(d) bob's upload signature moved onto carol's slot: refused", (await pqUpload(C, bobSig, bobAuth)) === 403);
  const after = Object.keys((await relay.get(id)).pq ?? {});
  check("after the attacks, the relay still holds only alice's signature", after.length === 1 && after[0] === String(A), after);

  // 4. carol, then round 2
  const rc = await review(carol);
  check("carol's phone opens it; Cross-Check verifies alice", rc.ok && rc.crossCheck.every((x) => x.ok), rc.refusals);
  await approveRound1(rc, carol, relay);
  const r2a = await approveRound2(await review(alice), alice, relay);
  const r2c = await approveRound2(await review(carol), carol, relay);
  check("round 2: both signed uploads accepted", r2a.done && r2c.done, [r2a, r2c]);
  console.log("Not broadcast. This test changes nothing on chain.");
} catch (e: any) {
  check("script ran", false, e.message);
} finally {
  chain.close();
  server.close();
}
console.log(fails ? `\n${fails} FAILED` : "\nall passed");
process.exit(fails ? 1 : 0);
