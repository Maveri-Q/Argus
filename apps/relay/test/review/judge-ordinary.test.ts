// Review (judge mode + ordinary routes): findings that FAIL on the current code.
import { describe, it, expect, beforeAll } from "vitest";
import { toBase64 } from "@cosmjs/encoding";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { generateMnemonic } from "@qorechain/sdk";
import { memberFromMnemonic, makeTreasuryKey, buildProposal, signRound1, MSG_SEND, DEMO_LIMITS, type MemberKeys } from "@argus/core";
import { createApp, type Store } from "../../src/app.ts";
import type { Chain, TreasuryOnChain } from "../../src/chain.ts";

const memStore = (): Store & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
};
const today = () => new Date().toISOString().slice(0, 10);

// ---------- F1: per-visitor limit keyed on a client-controlled header
describe("F1 per-visitor demo limit", () => {
  let funder: MemberKeys, b1: MemberKeys, b2: MemberKeys, judge: MemberKeys;
  beforeAll(async () => { [funder, b1, b2, judge] = await Promise.all([0, 1, 2, 3].map(() => memberFromMnemonic(generateMnemonic(256)))); });
  it("cannot be dodged by sending a made-up X-Forwarded-For (Cloudflare gives the real address in cf-connecting-ip)", async () => {
    const store = memStore();
    store.m.set(`demo:ip:${today()}:203.0.113.7`, String(DEMO_LIMITS.perIpPerDay)); // this visitor is at the limit
    const noChain: Chain = { treasury: async () => { throw new Error("x"); }, broadcast: async () => { throw new Error("x"); }, checkCard: async () => "x", txResult: async () => null, member: async () => { throw new Error("x"); }, newTreasury: async () => null };
    const app = createApp({ store, chain: noChain, demo: { keys: async () => ({ funder, bots: [b1, b2] }), rpc: "http://127.0.0.1:1" } });
    const r = await app.request("/demo/start", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "10.9.9.9" },
      body: JSON.stringify({ address: judge.address, classicalPublicKey: toBase64(judge.classicalPublicKey) }),
    });
    expect(r.status).toBe(429); // current code reads x-forwarded-for first, so it never sees the limit
  }, 30000);
});

// ---------- plain-proposal helpers
let ms: ReturnType<typeof makeTreasuryKey>;
let treasuryOnChain: TreasuryOnChain;
let mem: MemberKeys[];
beforeAll(async () => {
  mem = await Promise.all([0, 1, 2].map(() => memberFromMnemonic(generateMnemonic(256))));
  ms = makeTreasuryKey(mem.map((m) => m.classicalPublicKey), 2);
  treasuryOnChain = {
    address: ms.address, accountNumber: 7n, sequence: 3n, pubkey: ms.pubkey,
    memberClassicalKeys: mem.map((m) => m.classicalPublicKey), memberPqKeys: mem.map((m) => m.pqPublicKey), threshold: 2,
  };
});
const proposalWith = (uqor: number, title?: string) => buildProposal({
  chainId: "qorechain-diana", treasury: ms.address, multisig: ms.pubkey, accountNumber: 7n, sequence: 3n,
  messages: [{ typeUrl: MSG_SEND, value: MsgSend.encode({ fromAddress: ms.address, toAddress: ms.address, amount: [{ denom: "uqor", amount: String(uqor) }] }).finish() }],
  memo: "m" + uqor, gas: 200_000n, classicalSigners: [0, 1], title,
});
const mkApp = (txs: Record<string, any> = {}) => createApp({
  store: memStore(),
  chain: { treasury: async () => treasuryOnChain, broadcast: async () => ({ status: 500, body: "" }), checkCard: async () => "", txResult: async (h) => txs[h] ?? null, member: async () => { throw new Error("x"); }, newTreasury: async () => null },
});
const post = (a: ReturnType<typeof createApp>, path: string, body: unknown) =>
  a.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("F2 /proposals/:id/broadcasted", () => {
  it("does not record an unrelated transaction from the treasury as this proposal's broadcast", async () => {
    const HASH = "AB".repeat(32); // some OTHER committed tx sent by the same treasury
    const app = mkApp({ [HASH]: { code: 0, rawLog: "", sender: ms.address } });
    const { id } = await (await post(app, "/proposals", { proposal: proposalWith(1) })).json() as any;
    // nobody has signed anything: the proposal is not even ready to broadcast
    const r = await post(app, `/proposals/${id}/broadcasted`, { hash: HASH });
    expect(r.status).toBeGreaterThanOrEqual(400); // current code: 200, every phone now sees "broadcast: code 0"
    const rec = await (await app.request(`/proposals/${id}`)).json() as any;
    expect(rec.broadcast).toBeUndefined();
  }, 30000);
});

describe("F3 proposal list flooding", () => {
  it("an anonymous poster cannot push a real proposal out of the treasury's list", async () => {
    const app = mkApp();
    // A real Argus proposal is signed by its proposer's phone straight away (Intent Lock needs that first). An
    // unsigned one looks exactly like spam, so the fix protects proposals a member has signed. [Changed after the
    // review: the original test posted the real proposal unsigned.]
    const p = proposalWith(1, "real payment");
    const real = await (await post(app, "/proposals", { proposal: p })).json() as any;
    expect((await post(app, `/proposals/${real.id}/pq`, { slot: 0, signature: toBase64(signRound1(p, mem[0].pqSecretKey)) })).status).toBe(200);
    for (let i = 2; i < 230; i++) await post(app, "/proposals", { proposal: proposalWith(i, "spam") }); // no signature, no login
    const list = await (await app.request(`/treasuries/${ms.address}/proposals`)).json() as any[];
    expect(list.map((x) => x.id)).toContain(real.id); // current code keeps the newest 200 only
  }, 120000);
});
