// Step 21 (TESTNET): set up and test Judge Mode (DEMO ONLY).
//
//   npx tsx scripts/21-judge-mode.ts setup    make 3 new testnet keys (demo funder, bot 1, bot 2), saved only in
//                                            secrets/demo.json and never printed. alice sends the funder 10 QOR
//                                            and each bot 0.5 QOR, then each bot registers its ML-DSA-87 key.
//   npx tsx scripts/21-judge-mode.ts status   addresses and balances (read-only)
//   npx tsx scripts/21-judge-mode.ts topup [QOR]  alice sends the funder more test QOR (default 10, at most 20)
//   npx tsx scripts/21-judge-mode.ts secrets  put the 3 phrases into the relay Worker's secrets (wrangler secret put,
//                                            piped through stdin, never printed or written anywhere else)
//   npx tsx scripts/21-judge-mode.ts run [relay URL]
//                                            the whole judge route as a stranger, against a relay (default: a local
//                                            in-process relay with these keys): new judge key, funding, PQ key,
//                                            demo treasury, a 0.01 QOR payment co-signed by a bot, and every "Be the hacker" tamper.
// Safe to re-run: each setup step is skipped when it is already done.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { serve } from "@hono/node-server";
import { TxClient, directSignerFromPrivateKey, generateMnemonic } from "@qorechain/sdk";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { toBase64 } from "@cosmjs/encoding";
import {
  ChainSocket, RelayClient, fetchBalances, fetchPqKey, registerPqKey, memberFromMnemonic, fetchAccount, fetchMemberSet,
  buildProposal, decodeMessage, txByHash, DEMO_TAMPERS, caughtBy, intentSentence, intentMemo, reviewProposal, approveRound1, approveRound2, DEFAULT_RPC_HTTP,
  type MemberKeys,
} from "../packages/argus-core/src/index.ts";
import { createApp, type Store } from "../apps/relay/src/app.ts";
import { liveChain } from "../apps/relay/src/chain.ts";
import { NET, SECRETS_DIR, loadMembersFile, loadMember } from "./lib/env.ts";

const FILE = join(SECRETS_DIR, "demo.json");
const NAMES = ["funder", "bot1", "bot2"] as const;
const SECRET_NAMES = { funder: "DEMO_FUNDER_MNEMONIC", bot1: "DEMO_BOT1_MNEMONIC", bot2: "DEMO_BOT2_MNEMONIC" };
const [cmd, arg] = process.argv.slice(2);

function phrases(create = false): Record<(typeof NAMES)[number], string> {
  if (!existsSync(FILE)) {
    if (!create) throw new Error("no secrets/demo.json yet: run setup first");
    writeFileSync(FILE, JSON.stringify({ network: NET.chainId, note: "DEMO ONLY testnet keys for Judge Mode", funder: generateMnemonic(256), bot1: generateMnemonic(256), bot2: generateMnemonic(256) }, null, 2) + "\n");
    console.log("made 3 new testnet keys, saved in secrets/demo.json (not printed)");
  }
  const d = JSON.parse(readFileSync(FILE, "utf8"));
  if (d.network !== NET.chainId) throw new Error("demo.json is for another network");
  return d;
}
const keys = async (create = false) => {
  const p = phrases(create);
  const [funder, bot1, bot2] = await Promise.all(NAMES.map((n) => memberFromMnemonic(p[n])));
  return { funder, bots: [bot1, bot2] as [MemberKeys, MemberKeys] };
};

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
const qor = async (a: string) => BigInt((await fetchBalances(chain, a)).find((b) => b.denom === NET.denom)?.amount ?? "0");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const time = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
let t0 = Date.now();

async function post(base: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${j.error ?? ""}`);
  return j;
}

try {
  if (cmd === "setup") {
    const k = await keys(true);
    if ((await qor(k.funder.address)) === 0n) console.log(`alice sent the demo funder 10 QOR: ${await aliceSends(k.funder.address, 10_000_000n, "argus judge mode: demo funder (DEMO ONLY)")}`);
    // The chain refuses classical-only sends from an account with no post-quantum key, so the funder needs one too.
    if (!(await fetchPqKey(chain, k.funder.address))) console.log(`the funder registered its ML-DSA-87 key: ${await registerPqKey(chain, NET.chainId, k.funder)}`);
    for (const [i, b] of k.bots.entries()) {
      if ((await qor(b.address)) === 0n) {
        console.log(`alice sent bot ${i + 1} 0.5 QOR: ${await aliceSends(b.address, 500_000n, `argus judge mode: bot ${i + 1} (DEMO ONLY)`)}`);
        await sleep(6000);
      }
      if (!(await fetchPqKey(chain, b.address))) console.log(`bot ${i + 1} registered its ML-DSA-87 key: ${await registerPqKey(chain, NET.chainId, b)}`);
    }
  } else if (cmd === "status") {
    const k = await keys();
    for (const [n, m] of [["funder", k.funder], ["bot 1", k.bots[0]], ["bot 2", k.bots[1]]] as const)
      console.log(`${n.padEnd(7)} ${m.address}  ${Number(await qor(m.address)) / 1e6} QOR  ML-DSA-87 key ${(await fetchPqKey(chain, m.address)) ? "registered" : "missing"}`);
  } else if (cmd === "secrets") {
    const p = phrases();
    for (const n of NAMES) {
      const r = spawnSync("pnpm", ["--filter", "@argus/relay", "exec", "wrangler", "secret", "put", SECRET_NAMES[n]], { input: p[n], stdio: ["pipe", "inherit", "inherit"], shell: true });
      if (r.status !== 0) throw new Error(`wrangler secret put ${SECRET_NAMES[n]} failed`);
    }
  } else if (cmd === "run") {
    // A stranger: a brand-new key, made here, used once.
    let base = arg;
    let server: any;
    if (!base) {
      const k = await keys();
      const mem = new Map<string, string>();
      const store: Store = { get: async (x) => mem.get(x) ?? null, put: async (x, v) => void mem.set(x, v) };
      server = serve({ fetch: createApp({ store, chain: liveChain(), demo: { keys: async () => k, rpc: DEFAULT_RPC_HTTP } }).fetch, port: 8798 });
      base = "http://localhost:8798";
      console.log("local relay with the demo keys on", base);
    }
    try {
      t0 = Date.now();
      const judge = await memberFromMnemonic(generateMnemonic(256));
      console.log(`[${time()}] judge key made in memory: ${judge.address}`);
      const start = await post(base, "/demo/start", { address: judge.address, classicalPublicKey: toBase64(judge.classicalPublicKey) });
      console.log(`[${time()}] funded judge + demo treasury ${start.treasury}: ${start.fundTx}`);
      const pqTx = await registerPqKey(chain, NET.chainId, judge);
      console.log(`[${time()}] judge registered its ML-DSA-87 key: ${pqTx}`);
      const tre = await post(base, "/demo/treasury", { address: judge.address });
      console.log(`[${time()}] member set registered: ${tre.memberSetTx}`);

      // The judge proposes 0.01 QOR to the funder, exactly as Argus Eye's New payment does.
      const relay = new RelayClient(base);
      const acc = await fetchAccount(chain, start.treasury);
      const ms = (await fetchMemberSet(chain, start.treasury))!;
      const slot = ms.members.indexOf(judge.address);
      const status = await (await fetch(base + "/demo/status")).json() as any;
      const botSlot = ms.members.findIndex((a, i) => i !== slot);
      const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: start.treasury, toAddress: status.funder, amount: [{ denom: "uqor", amount: "10000" }] }).finish() };
      const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], start.treasury)!;
      const p = buildProposal({ chainId: NET.chainId, treasury: start.treasury, multisig: acc.multisig!, accountNumber: acc.accountNumber, sequence: acc.sequence, messages: [msg], memo: intentMemo({ proposer: slot, sentence, label: "Argus demo funder", reason: "judge test" }), gas: 350_000n, classicalSigners: [slot, botSlot].sort((a, b) => a - b), title: "Pay 0.01 QOR" });
      const { id } = await relay.create(p);
      let r = await reviewProposal({ id, relay, chain, chainId: NET.chainId, me: judge });
      if (!r.ok) throw new Error("judge's own review refused: " + r.refusals.join(" "));
      await approveRound1(r, judge, relay);
      console.log(`[${time()}] judge signed round 1 (ML-DSA-87) on proposal ${id.slice(0, 12)}…`);
      const co = await post(base, `/demo/cosign/${id}`);
      console.log(`[${time()}] bot (member ${co.bot + 1}) ${co.signed ? "signed" : "REFUSED"}: ${co.reasons.join("; ")}`);
      if (!co.signed) throw new Error("the bot refused an honest payment");
      const r2 = await approveRound2(r, judge, relay);
      if (!r2.done) throw new Error("round 2: " + r2.why);
      const b = await relay.broadcast(id);
      if (b.code !== 0) throw new Error(`broadcast: code ${b.code} ${b.rawLog}`);
      for (let i = 0; i < 30 && !(await txByHash(chain, b.hash).catch(() => null)); i++) await sleep(1500);
      console.log(`[${time()}] PAYMENT SENT, 2 of 3 ML-DSA-87 (judge + bot): ${b.hash}`);

      // Be the hacker: every tamper the judge can pick, checked by the judge's own review.
      // "none" must pass every check (the control); the rest must be refused; no bot may ever sign any of them.
      let ok = true;
      for (const t of DEMO_TAMPERS) {
        const atk = await post(base, "/demo/tamper", { address: judge.address, change: t.id });
        r = await reviewProposal({ id: atk.id, relay, chain, chainId: NET.chainId, me: judge });
        const co2 = await post(base, `/demo/cosign/${atk.id}`);
        const want = t.id === "none";
        const good = r.ok === want && atk.botBChecksPassed === want && !co2.signed;
        ok &&= good;
        console.log(`[${time()}] tamper "${t.id}": judge's checks ${r.ok ? "passed" : `refused (caught by ${caughtBy(r).join(", ")})`}; other bot's checks ${atk.botBChecksPassed ? "passed" : "refused"}; bot signed: ${co2.signed} -> ${good ? "as expected" : "PROBLEM"}`);
      }
      console.log(`\nResult: ${ok ? "PASS" : "FAIL"} in ${time()}`);
      process.exitCode = ok ? 0 : 1;
    } finally {
      server?.close();
    }
  } else if (cmd === "topup") {
    // alice tops up the demo funder before judging, so Judge Mode does not run dry. Capped at 20 QOR.
    const n = Number(process.argv[3] ?? "10");
    if (!(n > 0 && n <= 20)) throw new Error("usage: topup [QOR, at most 20]");
    const k = await keys(false);
    console.log(`funder had ${Number(await qor(k.funder.address)) / 1e6} QOR`);
    console.log(`alice sent the demo funder ${n} QOR: ${await aliceSends(k.funder.address, BigInt(Math.round(n * 1e6)), "argus judge mode: top up the demo funder (DEMO ONLY)")}`);
  } else {
    console.log("usage: tsx scripts/21-judge-mode.ts setup | status | secrets | topup [QOR] | run [relay URL]");
  }
} finally {
  chain.close();
}
