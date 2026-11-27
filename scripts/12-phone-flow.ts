// Step 12 (TESTNET): the phone logic (argus-core signer.ts) end to end, without phones.
// A real relay on localhost, three "phones" in this process, the chain over the RPC WebSocket.
// Also: a relay that swaps the bytes is caught; a CRITICAL call needs the typed phrase.
// Simulates by default. --broadcast sends the 0.1 QOR test payment.
import { serve } from "@hono/node-server";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import { encodeFunctionData, parseAbi } from "viem";
import { crossvm, qorechainRegistry } from "@qorechain/sdk";
import {
  makeTreasuryKey, multisigDirectAuthInfo, ChainSocket, fetchAccount, simulateTx, RelayClient,
  reviewProposal, approveRound1, approveRound2, CRITICAL_PHRASE, type Proposal, type MemberKeys,
} from "../packages/argus-core/src/index.ts";
import { createApp, type Store } from "../apps/relay/src/app.ts";
import { liveChain } from "../apps/relay/src/chain.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { GAS_PRICE_UQOR } from "./lib/multisig-tx.ts";

const broadcast = process.argv.includes("--broadcast");
const mem = new Map<string, string>();
const store: Store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
const server = serve({ fetch: createApp({ store, chain: liveChain() }).fetch, port: 8799 });
const relay = new RelayClient("http://localhost:8799");
const chain = new ChainSocket();
let fails = 0;
const check = (label: string, cond: boolean, detail?: unknown) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${cond || detail === undefined ? "" : "  " + JSON.stringify(detail)}`);
  if (!cond) fails++;
};

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const phones: Record<string, MemberKeys> = Object.fromEntries(members.map((m) => [m.name, {
  address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey,
  pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey,
}]));
const acc = await fetchAccount(chain, treasury.address);

function proposal(msgs: any[], title: string, gas = 400_000n, signers = [0, 1]): Proposal {
  const fee = { amount: [{ denom: NET.denom, amount: String(Math.ceil(Number(gas) * GAS_PRICE_UQOR)) }], gasLimit: gas, payer: "", granter: "" };
  return {
    v: 1, chainId: NET.chainId, treasury: treasury.address, accountNumber: acc.accountNumber.toString(), sequence: acc.sequence.toString(),
    bodyBytes: toBase64(TxBody.encode({ messages: msgs, memo: "argus: phone flow", timeoutHeight: 0n, extensionOptions: [], nonCriticalExtensionOptions: [] }).finish()),
    authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, signers, acc.sequence, fee)).finish()),
    classicalSigners: signers, title,
  };
}
const send = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: phones.alice.address, amount: [{ denom: NET.denom, amount: "100000" }] }).finish() };

// ---- 1. normal payment: alice and carol approve (slots 0 and 1)
const p = proposal([send], "Send 0.1 QOR to alice (phone flow)");
const { id } = await relay.create(p);
const ra = await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: phones.alice });
check("alice's phone: all checks pass", ra.ok, ra.refusals);
check("alice's phone: chain reads it the same way", ra.chainAgrees);
console.log(`     ${ra.english.join(" / ")}\n     fee ${ra.fee}\n     fingerprint: ${ra.fingerprint.words.join(" ")}`);
const rc = await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: phones.carol });
check("carol's phone shows the same 4 words", rc.fingerprint.words.join() === ra.fingerprint.words.join());
await approveRound1(ra, phones.alice, relay);
await approveRound1(rc, phones.carol, relay);
const r2a = await approveRound2(await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: phones.alice }), phones.alice, relay);
const r2c = await approveRound2(await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: phones.carol }), phones.carol, relay);
check("round 2 signed by alice and carol after their final-body checks", r2a.done && r2c.done, [r2a, r2c]);
const rec = await relay.get(id);
check("relay assembled the tx", Boolean(rec.txBytes));
const sim = await simulateTx(chain, fromBase64(rec.txBytes!)).catch((e) => e as Error);
check("chain simulates it (direct WebSocket)", !(sim instanceof Error), String(sim));

// ---- 2. a hacked relay swaps the bytes after the QR was shown
const p2 = proposal([send], "tamper test");
const { id: id2 } = await relay.create(p2);
const key = `p:${id2}`;
const stored = JSON.parse(mem.get(key)!);
const evil = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: phones.bob.address, amount: [{ denom: NET.denom, amount: "20000000" }] }).finish() };
stored.proposal.bodyBytes = toBase64(TxBody.encode({ messages: [evil], memo: "argus: phone flow", timeoutHeight: 0n, extensionOptions: [], nonCriticalExtensionOptions: [] }).finish());
mem.set(key, JSON.stringify(stored));
const rt = await reviewProposal({ id: id2, relay, chain, chainId: NET.chainId, me: phones.alice });
check("swapped bytes refused (they don't match the scanned code)", !rt.ok && rt.refusals[0].includes("do not match"), rt.refusals);
const refused = await approveRound1(rt, phones.alice, relay).then(() => false, () => true);
check("and the phone will not sign them", refused);

// ---- 3. CRITICAL: renounceOwnership on the vault needs the typed phrase
const vault = "0x9b5a797e9ed298f808e32912ed77516d67b238b7";
const data = encodeFunctionData({ abi: parseAbi(["function renounceOwnership()"]), functionName: "renounceOwnership" });
const msg = qorechainRegistry().encodeAsAny(crossvm.crossVmCall({ sender: treasury.address, sourceVm: "cosmwasm", targetVm: "evm", targetContract: vault, payload: fromBase64(Buffer.from(data.slice(2), "hex").toString("base64")), funds: [] }));
const p3 = proposal([msg], "renounce (must never be broadcast)");
const { id: id3 } = await relay.create(p3);
const r3 = await reviewProposal({ id: id3, relay, chain, chainId: NET.chainId, me: phones.alice });
check("renounceOwnership flagged CRITICAL", r3.critical, r3.flags);
console.log(`     ${r3.english.join(" / ")}`);
check("chain reads the call the same way", r3.chainAgrees, r3.refusals);
const noPhrase = await approveRound1(r3, phones.alice, relay).then(() => false, () => true);
check("signing without the phrase refused", noPhrase);
check("phrase is the documented one", CRITICAL_PHRASE === "I understand the risk");
// (we do not sign it with the phrase: this proposal must never get close to the threshold)

// ---- 4. a non-member phone is refused
const outsider: MemberKeys = { ...phones.alice, address: "qor1z3wgux3us5tjraluraptwn00039wtt368z236v" };
const ro = await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: outsider });
check("non-member refused", !ro.ok && ro.refusals.some((x) => x.includes("not a member")), ro.refusals);

if (broadcast && fails === 0) console.log("broadcast:", JSON.stringify(await relay.broadcast(id)));
chain.close();
server.close();
console.log(fails ? `${fails} FAILED` : "all phone-flow checks passed");
process.exit(fails ? 1 : 0);
