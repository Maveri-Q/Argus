// Step 17 (TESTNET): Intent Lock and Cross-Check, end to end, with the phone logic from argus-core.
// A relay runs in this process (so we can play a hacked relay), the chain is the real testnet over the RPC WebSocket.
//
//   1. alice proposes "Pay 0.1 QOR to alice" from her phone: the intent sentence is made by code and put in the memo;
//      she confirms it (round 1). carol's phone cross-checks alice's signature over these bytes and the intent
//      against the decoded bytes, signs, round 2, broadcast (with --broadcast).
//   2. Attack: a hacked dashboard changes the transaction after the intent was signed.
//      (a) new recipient, old memo: the intent no longer matches the bytes -> refused.
//      (b) new recipient AND a memo rewritten to match, alice's old signature copied over: Cross-Check -> refused.
//   3. Attack: an intent "signed" by someone who is not a member.
//      (a) the memo names member 1, the signature is from an outsider's ML-DSA-87 key -> refused.
//      (b) the memo names member 4 of a 3-member treasury -> refused.
// Run: npx tsx scripts/17-intent-lock.ts [--broadcast]
import { serve } from "@hono/node-server";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { toBase64 } from "@cosmjs/encoding";
import { derivePqcCanonical, deriveNativeAccount, generateMnemonic } from "@qorechain/sdk";
import {
  makeTreasuryKey, ChainSocket, fetchAccount, RelayClient, buildProposal, decodeMessage, intentSentence, intentMemo,
  reviewProposal, approveRound1, approveRound2, signRound1, type MemberKeys, type Proposal,
} from "../packages/argus-core/src/index.ts";
import { createApp, type Store } from "../apps/relay/src/app.ts";
import { liveChain } from "../apps/relay/src/chain.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";

const doBroadcast = process.argv.includes("--broadcast");
const mem = new Map<string, string>();
const store: Store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
const server = serve({ fetch: createApp({ store, chain: liveChain() }).fetch, port: 8798 });
const relay = new RelayClient("http://localhost:8798");
const chain = new ChainSocket();
let fails = 0;
const results: string[] = [];
const check = (label: string, cond: boolean, detail?: unknown) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${cond || detail === undefined ? "" : "  " + JSON.stringify(detail)}`);
  if (!cond) fails++;
  results.push(`${cond ? "PASS" : "FAIL"} ${label}`);
};

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const phone = (name: string): MemberKeys => {
  const m = members.find((x) => x.name === name)!;
  return { address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey, pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey };
};
const alice = phone("alice"), carol = phone("carol"), bob = phone("bob");
const acc = await fetchAccount(chain, treasury.address);
const slotOf = (k: MemberKeys) => acc.memberClassicalKeys.findIndex((x) => toBase64(x) === toBase64(k.classicalPublicKey));
const A = slotOf(alice), C = slotOf(carol);
const review = (id: string, me: MemberKeys) => reviewProposal({ id, relay, chain, chainId: NET.chainId, me });

const sendMsg = (to: string, uqor: string) => ({ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: to, amount: [{ denom: "uqor", amount: uqor }] }).finish() });
/** What Argus Eye's "New payment" screen does: build the tx, make the sentence from it, put it in the memo. */
function newPayment(proposer: number, to: string, uqor: string, label?: string, reason?: string, memoOverride?: string): Proposal {
  const msg = sendMsg(to, uqor);
  const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], treasury.address)!;
  return buildProposal({
    chainId: NET.chainId, treasury: treasury.address, multisig: treasury.pubkey, accountNumber: acc.accountNumber, sequence: acc.sequence,
    messages: [msg], memo: memoOverride ?? intentMemo({ proposer, sentence, label, reason }), gas: 350_000n, classicalSigners: [A, C],
  });
}

// ---- 1. the normal flow
const p = newPayment(A, alice.address, "100000", "alice (test)", "Intent Lock test");
console.log(`memo: ${TxMemo(p)}`);
const { id } = await relay.create(p);
const carolEarly = await review(id, carol);
check("carol's phone waits for the proposer's confirmation first", !carolEarly.ok && carolEarly.waitingForProposer, carolEarly.refusals);
const ra = await review(id, alice);
check("alice's phone: she is the proposer, all checks pass", ra.ok && ra.iAmProposer, ra.refusals);
check("alice's phone: intent matches the bytes", ra.intent?.sentence === `Pay 0.1 QOR to ${alice.address}`, ra.intent);
await approveRound1(ra, alice, relay);
const rc = await review(id, carol);
check("carol's phone: Cross-Check verifies alice's signature over these exact bytes", rc.crossCheck.length === 1 && rc.crossCheck[0].slot === A && rc.crossCheck[0].ok, rc.crossCheck);
check("carol's phone: intent matches, all checks pass", rc.ok && !rc.iAmProposer, rc.refusals);
await approveRound1(rc, carol, relay);
const r2a = await approveRound2(await review(id, alice), alice, relay);
const r2c = await approveRound2(await review(id, carol), carol, relay);
check("round 2: both final-body checks passed and both signed", r2a.done && r2c.done, [r2a, r2c]);

// ---- 2. hacked dashboard changes the tx after the intent was signed
const mallory = bob.address; // stands in for the attacker's address
// (a) new recipient, same memo
const pA = newPayment(A, mallory, "100000", undefined, undefined, TxMemo(newPayment(A, alice.address, "100000", "alice (test)", "Intent Lock test")));
const { id: idA } = await relay.create(pA);
const rA = await review(idA, carol);
check("attack 2a: changed recipient under the old intent -> refused (intent mismatch)", !rA.ok && rA.refusals.some((x) => x.includes("signed intent says")), rA.refusals);
// (b) new recipient, memo rewritten to match, alice's real signature (over the original bytes) copied across by the relay
const pB = newPayment(A, mallory, "100000");
const { id: idB } = await relay.create(pB);
const recB = JSON.parse(mem.get(`p:${idB}`)!);
recB.pq[String(A)] = toBase64(signRound1(p, alice.pqSecretKey));
mem.set(`p:${idB}`, JSON.stringify(recB));
const rB = await review(idB, carol);
check("attack 2b: rewritten intent with alice's old signature -> refused (Cross-Check)", !rB.ok && rB.refusals.some((x) => x.includes(`Member ${A + 1}'s signature does not match`)), rB.refusals);
check("attack 2b: and carol's phone will not sign", await approveRound1(rB, carol, relay).then(() => false, () => true));

// ---- 3. intent from a non-member
const outsiderPhrase = generateMnemonic(256); // throwaway, never funded
const outsider = derivePqcCanonical((await deriveNativeAccount(outsiderPhrase)).address, outsiderPhrase);
const pC = newPayment(A, mallory, "100000");
const { id: idC } = await relay.create(pC);
const recC = JSON.parse(mem.get(`p:${idC}`)!);
recC.pq[String(A)] = toBase64(signRound1(pC, outsider.secretKey));
mem.set(`p:${idC}`, JSON.stringify(recC));
const rC3 = await review(idC, carol);
check("attack 3a: intent 'signed' by an outsider's ML-DSA-87 key as member 1 -> refused", !rC3.ok && rC3.refusals.some((x) => x.includes("does not match these bytes")), rC3.refusals);
const pD = newPayment(3, mallory, "100000");
const { id: idD } = await relay.create(pD);
const rD = await review(idD, carol);
check("attack 3b: intent from 'member 4' of a 3-member treasury -> refused", !rD.ok && rD.refusals.some((x) => x.includes("member 4")), rD.refusals);

if (doBroadcast && fails === 0) {
  const b = await relay.broadcast(id);
  console.log("broadcast:", JSON.stringify(b));
}
chain.close();
server.close();
console.log(fails ? `${fails} FAILED` : "all Intent Lock checks passed");
process.exit(fails ? 1 : 0);

function TxMemo(x: Proposal): string {
  return decodeMemo(x.bodyBytes);
}
function decodeMemo(b64: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return TxBodyDecode(b64).memo;
}
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { fromBase64 } from "@cosmjs/encoding";
function TxBodyDecode(b64: string) { return TxBody.decode(fromBase64(b64)); }
