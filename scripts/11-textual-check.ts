// Step 11 (TESTNET, read-only): our predicted textual lines vs the chain's, over the RPC WebSocket.
// Same path the phone uses (no Argus server). --record saves the chain's answers as test fixtures.
// Usage: tsx scripts/11-textual-check.ts [--record]
import { writeFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import { qorechainTypes } from "@qorechain/sdk";
import { ChainSocket, fetchAccount, fetchMemberSet } from "../packages/argus-core/src/chain.ts";
import { checkWithChain } from "../packages/argus-core/src/textual.ts";

const record = process.argv.includes("--record");
const CHAIN = "qorechain-diana";
const T = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", A = "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm";
const send = (amt: any[], from = T) => ({ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: from, toAddress: A, amount: amt }).finish() });
const xvm = (o: any) => ({ typeUrl: "/qorechain.crossvm.v1.MsgCrossVMCall", value: qorechainTypes.crossvm.MsgCrossVMCall.encode(qorechainTypes.crossvm.MsgCrossVMCall.fromPartial({ sender: T, sourceVm: "cosmwasm", targetVm: "evm", targetContract: "0x9b5a797e9ed298f808e32912ed77516d67b238b7", payload: new Uint8Array([1, 2, 3]), ...o })).finish() });
const body = (msgs: any[], extra: any = {}) => TxBody.encode({ messages: msgs, memo: "", timeoutHeight: 0n, extensionOptions: [], nonCriticalExtensionOptions: [], ...extra }).finish();
const auth = (amt: any[] = [{ denom: "uqor", amount: "48215" }], gas = 321433n, payer = "", granter = "") => AuthInfo.encode({ signerInfos: [], fee: { amount: amt, gasLimit: gas, payer, granter } }).finish();

const cases: { name: string; body: Uint8Array; auth: Uint8Array }[] = [
  { name: "big and fractional amount", body: body([send([{ denom: "uqor", amount: "1234567890123" }])]), auth: auth([{ denom: "uqor", amount: "1" }]) },
  { name: "tiny amount, zero fee", body: body([send([{ denom: "uqor", amount: "1" }])]), auth: auth([{ denom: "uqor", amount: "0" }]) },
  { name: "two coins, unknown denom", body: body([send([{ denom: "uqor", amount: "1500000" }, { denom: "ufoo", amount: "7" }])]), auth: auth() },
  { name: "denoms sort by display name", body: body([send([{ denom: "zzz", amount: "1234" }, { denom: "uqor", amount: "1000000" }, { denom: "abc", amount: "5" }])]), auth: auth() },
  { name: "no amount, no fee coins", body: body([send([])]), auth: auth([]) },
  { name: "cross-VM with funds and async", body: body([xvm({ funds: [{ denom: "uqor", amount: "2500000" }], async: true, asyncGasLimit: 500000n, asyncMaxFactor: 2n })]), auth: auth() },
  { name: "cross-VM long payload (hashed)", body: body([xvm({ payload: new Uint8Array(36).fill(7) })]), auth: auth() },
  { name: "cross-VM 35-byte payload (shown)", body: body([xvm({ payload: new Uint8Array(35).fill(171) })]), auth: auth() },
  { name: "two messages, memo, timeout", body: body([send([{ denom: "uqor", amount: "1000000" }]), xvm({})], { memo: "hi there", timeoutHeight: 10900000n }), auth: auth() },
  { name: "fee payer and granter", body: body([send([{ denom: "uqor", amount: "1000000" }])]), auth: auth(undefined, undefined, A, A) },
];
// the three real testnet txs
const fxDir = join(process.cwd(), "fixtures", "chain-txs");
for (const f of readdirSync(fxDir)) {
  const fx = JSON.parse(readFileSync(join(fxDir, f), "utf8"));
  const raw = TxRaw.decode(fromBase64(fx.txBase64));
  const b = TxBody.decode(raw.bodyBytes);
  b.extensionOptions = []; // what the members approved (before the PQ extension was added)
  cases.push({ name: `real tx ${f.slice(0, 8)}`, body: TxBody.encode(b).finish(), auth: raw.authInfoBytes });
}

const c = new ChainSocket();
let fails = 0;
const outDir = join(process.cwd(), "fixtures", "textual");
if (record) mkdirSync(outDir, { recursive: true });
for (const t of cases) {
  const r = await checkWithChain(c, CHAIN, t.body, t.auth);
  console.log(`${r.ok ? "ok  " : "FAIL"} ${t.name}`);
  if (!r.ok) {
    fails++;
    for (const p of r.problems) console.log("       " + p);
  }
  if (record && r.chain.length) {
    const file = t.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase() + ".json";
    writeFileSync(join(outDir, file), JSON.stringify({ name: t.name, chainId: CHAIN, source: "rpc-testnet.qore.host websocket, qorechain.pqc.v1.Textual/TextualSignDoc", bodyBytes: toBase64(t.body), authInfoBytes: toBase64(t.auth), screens: r.chain }, null, 1));
  }
}

// the chain refuses what it cannot decode, and so do we
const bad = await checkWithChain(c, CHAIN, body([{ typeUrl: "/evil.v1.MsgDrain", value: new Uint8Array([10, 1, 65]) }]), auth());
console.log(`${!bad.ok ? "ok  " : "FAIL"} unknown message refused (${bad.problems[0]})`);
if (bad.ok) fails++;
const empty = await checkWithChain(c, CHAIN, body([]), auth());
console.log(`${!empty.ok ? "ok  " : "FAIL"} empty transaction refused (${empty.problems[0]?.slice(0, 90)})`);
if (empty.ok) fails++;

// account and member set over the same socket
const acc = await fetchAccount(c, T);
const ms = await fetchMemberSet(c, T);
console.log(`ok   treasury account #${acc.accountNumber}, sequence ${acc.sequence}, ${acc.memberClassicalKeys.length} classical keys; PQ set ${ms?.threshold}-of-${ms?.publicKeys.length} v${ms?.version}`);
c.close();
console.log(fails ? `${fails} FAILED` : "all textual checks passed");
process.exit(fails ? 1 : 0);
