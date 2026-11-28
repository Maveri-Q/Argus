// Step 19 (TESTNET): a new member joins, using the SAME code as Argus Eye's "Join a treasury" screen
// (packages/argus-core/src/join.ts, over the RPC WebSocket only).
//
//   npx tsx scripts/19-join.ts status <name>    read-only: what is on chain for that member
//   npx tsx scripts/19-join.ts dave             make dave (a new testnet key, saved only in secrets/dave.json,
//                                               never printed), alice sends dave 2 QOR if dave has none, then
//                                               dave registers his ML-DSA-87 key, his ML-KEM-1024 key and his card.
//   npx tsx scripts/19-join.ts fund <qor1…> [QOR] alice sends test QOR (default 0.5) to a new phone, to test the Eye
//                                               screen. Refuses an address that already has QOR.
// Safe to re-run: each step is skipped when it is already done.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TxClient, directSignerFromPrivateKey, generateMnemonic } from "@qorechain/sdk";
import { deriveSealKeys } from "@qorechain/qoreseal";
import { ChainSocket, RelayClient, fetchBalances, joinStatus, registerPqKey, registerKemKey, publishCard, type MemberKeys } from "../packages/argus-core/src/index.ts";
import { NET, SECRETS_DIR, loadMembersFile, loadMember, type MemberSecret } from "./lib/env.ts";

const RELAY = "https://argus-relay.argus-qday.workers.dev";
const [cmd, who] = process.argv.slice(2);
const DAVE_FILE = join(SECRETS_DIR, "dave.json");

async function keysOf(s: MemberSecret): Promise<MemberKeys> {
  const m = await loadMember(s);
  return { address: m.classical.address, classicalPublicKey: m.classical.publicKey, classicalPrivateKey: m.classical.privateKey, pqPublicKey: m.pqc.publicKey, pqSecretKey: m.pqc.secretKey, sealKeys: deriveSealKeys({ mnemonic: s.mnemonic, index: 0 }) };
}
function secretFor(name: string): MemberSecret {
  if (name === "dave") {
    if (!existsSync(DAVE_FILE)) {
      writeFileSync(DAVE_FILE, JSON.stringify({ network: NET.chainId, name: "dave", mnemonic: generateMnemonic(256) }, null, 2) + "\n");
      console.log("made a new testnet key for dave, saved in secrets/dave.json (not printed)");
    }
    const d = JSON.parse(readFileSync(DAVE_FILE, "utf8"));
    if (d.network !== NET.chainId) throw new Error("dave.json is for another network");
    return d;
  }
  const s = loadMembersFile().members.find((m) => m.name === name);
  if (!s) throw new Error(`no member called ${name}`);
  return s;
}

async function aliceSends(to: string, uqor: bigint, memo: string): Promise<string> {
  const alice = await loadMember(loadMembersFile().members.find((m) => m.name === "alice")!);
  const signer = await directSignerFromPrivateKey(alice.classical.privateKey, "qor");
  const c = await TxClient.connect({ rpcEndpoint: NET.rpc, signer, rest: NET.rest, pqcKeypair: alice.pqc });
  try {
    const r = await c.signAndBroadcast([{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: alice.classical.address, toAddress: to, amount: [{ denom: NET.denom, amount: String(uqor) }] } }], "auto", memo);
    if (r.code !== 0) throw new Error(`send: ${r.rawLog}`);
    return r.transactionHash;
  } finally {
    c.disconnect();
  }
}

const chain = new ChainSocket();
const relay = new RelayClient(RELAY);
const show = (st: Awaited<ReturnType<typeof joinStatus>>) =>
  console.log(`${st.address}: on chain ${st.exists ? "yes" : "no"}, ${Number(st.uqor) / 1e6} QOR, ML-DSA-87 key ${st.pqKey}, ML-KEM-1024 key ${st.kemKey}, card ${st.card}`);
try {
  if (cmd === "status") {
    show(await joinStatus(chain, relay, await keysOf(secretFor(who ?? "alice"))));
  } else if (cmd === "dave") {
    const dave = await keysOf(secretFor("dave"));
    let st = await joinStatus(chain, relay, dave);
    show(st);
    if (st.uqor === 0n) {
      console.log(`alice sent dave 2 QOR: ${await aliceSends(dave.address, 2_000_000n, "argus: fund new member dave")}`);
      await new Promise((ok) => setTimeout(ok, 6000));
    }
    if (st.pqKey === "different" || st.kemKey === "different") throw new Error("dave's account holds other keys than this phrase. Stop.");
    if (st.pqKey === "missing") console.log(`dave registered his ML-DSA-87 key (classical-only bootstrap, proof of possession): ${await registerPqKey(chain, NET.chainId, dave)}`);
    if (st.kemKey === "missing") console.log(`dave registered his ML-KEM-1024 key (hybrid-signed): ${await registerKemKey(chain, NET.chainId, dave)}`);
    st = await joinStatus(chain, relay, dave);
    if (st.card !== "matches") { await publishCard(relay, NET.chainId, dave); console.log("dave published his recipient card (relay checked it against the chain)"); }
    show(await joinStatus(chain, relay, dave));
  } else if (cmd === "fund") {
    const qor = Number(process.argv[4] ?? "0.5");
    if (!/^qor1[0-9a-z]{38}$/.test(who ?? "") || !(qor > 0 && qor <= 1)) throw new Error("usage: fund <qor1… address> [QOR, at most 1]");
    const bal = await fetchBalances(chain, who!);
    if (bal.some((b) => b.denom === NET.denom && BigInt(b.amount) > 0n)) throw new Error("that address already has QOR");
    console.log(`alice sent ${qor} QOR to ${who}: ${await aliceSends(who!, BigInt(Math.round(qor * 1e6)), "argus: test QOR for a new phone")}`);
  } else {
    console.log("usage: tsx scripts/19-join.ts status <name> | dave");
  }
} finally {
  chain.close();
}
