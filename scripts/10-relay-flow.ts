// Step 10 (TESTNET): the relay in-process, driven like the phones would drive it.
// Checks the refusals too (bad signature, wrong member, round 2 too early). Simulates by default.
// Usage: tsx scripts/10-relay-flow.ts [--broadcast]
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo, SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import {
  makeTreasuryKey,
  multisigDirectAuthInfo,
  signRound1,
  checkFinalBody,
  round2SignDoc,
  type Proposal,
} from "../packages/argus-core/src/index.ts";
import { createApp, type Store } from "../apps/relay/src/app.ts";
import { liveChain } from "../apps/relay/src/chain.ts";
import { ChainSocket, simulateTx } from "../packages/argus-core/src/chain.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { accountInfo, GAS_PRICE_UQOR } from "./lib/multisig-tx.ts";

const broadcast = process.argv.includes("--broadcast");
const mem = new Map<string, string>();
const store: Store = { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) };
const app = createApp({ store, chain: liveChain() });
const call = async (method: string, path: string, body?: unknown) => {
  const r = await app.request(path, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: (await r.json()) as any };
};
let failures = 0;
const expect = (label: string, cond: boolean, detail: unknown) => {
  console.log(`${cond ? "ok  " : "FAIL"} ${label}${cond ? "" : "  " + JSON.stringify(detail)}`);
  if (!cond) failures++;
};

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const bySlot = treasury.memberOrder.map((a) => members.find((m) => m.classical.address === a)!);
const { accountNumber, sequence } = await accountInfo(treasury.address);

const gas = 300_000n;
const body: TxBody = {
  messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: bySlot[2].classical.address, amount: [{ denom: NET.denom, amount: "100000" }] }).finish() }],
  memo: "argus: relay flow",
  timeoutHeight: 0n,
  extensionOptions: [],
  nonCriticalExtensionOptions: [],
};
const fee = { amount: [{ denom: NET.denom, amount: String(Math.ceil(Number(gas) * GAS_PRICE_UQOR)) }], gasLimit: gas, payer: "", granter: "" };
const p: Proposal = {
  v: 1, chainId: NET.chainId, treasury: treasury.address,
  accountNumber: accountNumber.toString(), sequence: sequence.toString(),
  bodyBytes: toBase64(TxBody.encode(body).finish()),
  authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, [1, 2], sequence, fee)).finish()),
  classicalSigners: [1, 2],
  title: "Send 0.1 QOR to bob (relay flow)",
};

// a stale proposal is refused
const stale = await call("POST", "/proposals", { proposal: { ...p, sequence: (sequence - 1n).toString() } });
expect("stale sequence refused", stale.status === 400, stale.j);

const created = await call("POST", "/proposals", { proposal: p });
expect("proposal accepted", created.status === 200, created.j);
const id = created.j.id;

const early = await call("POST", `/proposals/${id}/classical`, { slot: 1, signature: toBase64(new Uint8Array(64)) });
expect("round 2 before round 1 refused (409)", early.status === 409, early.j);

const s1 = signRound1(p, bySlot[1].pqc.secretKey);
const wrong = await call("POST", `/proposals/${id}/pq`, { slot: 0, signature: toBase64(s1) });
expect("carol's signature posted as alice's refused", wrong.status === 400, wrong.j);
const flipped = s1.slice();
flipped[100] ^= 1;
const forged = await call("POST", `/proposals/${id}/pq`, { slot: 1, signature: toBase64(flipped) });
expect("tampered signature refused", forged.status === 400, forged.j);

const r1 = await call("POST", `/proposals/${id}/pq`, { slot: 1, signature: toBase64(s1) });
expect("carol's PQ signature accepted (1 of 2)", r1.status === 200 && r1.j.pq === 1 && !r1.j.finalBody, r1.j);
const r2 = await call("POST", `/proposals/${id}/pq`, { slot: 2, signature: toBase64(signRound1(p, bySlot[2].pqc.secretKey)) });
expect("bob's PQ signature accepted, final body fixed", r2.status === 200 && Boolean(r2.j.finalBody), r2.j);
const late = await call("POST", `/proposals/${id}/pq`, { slot: 0, signature: toBase64(signRound1(p, bySlot[0].pqc.secretKey)) });
expect("PQ signature after the body is fixed refused (409)", late.status === 409, late.j);

// round 2: each phone checks the final body against the approved proposal before signing
const rec = (await call("GET", `/proposals/${id}`)).j;
const finalBody = fromBase64(rec.finalBody);
const fb = checkFinalBody(p, finalBody, bySlot.map((m) => m.pqc.publicKey), treasury.threshold);
expect("phones' final-body check passes", fb.length === 0, fb);
const doc = round2SignDoc(p, finalBody);
const outsider = await call("POST", `/proposals/${id}/classical`, { slot: 0, signature: toBase64(new Uint8Array(64)) });
expect("round-2 signature from outside the agreed set refused", outsider.status === 400, outsider.j);
for (const s of [1, 2]) {
  const w = await DirectSecp256k1Wallet.fromKey(bySlot[s].classical.privateKey, "qor");
  const sig = (await w.signDirect(bySlot[s].classical.address, doc)).signature.signature;
  const r = await call("POST", `/proposals/${id}/classical`, { slot: s, signature: sig });
  expect(`member ${s} classical signature accepted`, r.status === 200, r.j);
}
const ready = (await call("GET", `/proposals/${id}`)).j;
expect("tx assembled", Boolean(ready.txBytes), ready);

// simulate the way the dashboard will: straight to the chain over the RPC WebSocket
const sock = new ChainSocket();
const sim = await simulateTx(sock, fromBase64(ready.txBytes)).catch((e) => e as Error);
sock.close();
expect("chain simulates the relay's tx (direct WebSocket)", !(sim instanceof Error), sim);
if (!(sim instanceof Error)) console.log(`   gas used ${sim.gasUsed}`);
const gone = await app.request("/chain/cosmos/auth/v1beta1/accounts/" + treasury.address);
expect("relay has no chain pass-through", gone.status === 404, gone.status);

if (broadcast && failures === 0) {
  const b = await call("POST", `/proposals/${id}/broadcast`);
  console.log(JSON.stringify(b.j));
}
console.log(failures ? `${failures} FAILED` : "all relay checks passed");
process.exit(failures ? 1 : 0);
