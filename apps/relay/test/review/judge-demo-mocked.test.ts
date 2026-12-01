// Review (judge mode): these need the chain, so the chain helpers are replaced. Both tests FAIL on the current code.
import { describe, it, expect, vi, beforeAll } from "vitest";
import { toBase64 } from "@cosmjs/encoding";
import { generateMnemonic } from "@qorechain/sdk";

const calls = { fund: 0 };
vi.mock("@argus/core", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    ChainSocket: class { constructor(_: string) {} },
    fetchBalances: async () => [{ denom: "uqor", amount: "50000000" }],
    fundDemo: async () => { calls.fund++; throw new Error("Sent (ABCD), but it is not in a block after 60 seconds. Check it on the explorer, then try again."); },
    fetchBaseAccount: async () => ({ accountNumber: 1n, sequence: 1n }),
    reviewProposal: async () => ({ ok: true, refusals: [], crossCheck: [], intent: null, summary: { messages: [] }, flags: [], critical: false, proposal: { treasury: "x" } }),
  };
});
const { memberFromMnemonic, demoTreasuryKey } = await import("@argus/core");
const { createApp } = await import("../../src/app.ts");

const store = () => { const m = new Map<string, string>(); return { m, get: async (k: string) => m.get(k) ?? null, put: async (k: string, v: string) => void m.set(k, v) }; };
let funder: any, b1: any, b2: any, judge: any;
beforeAll(async () => { [funder, b1, b2, judge] = await Promise.all([0, 1, 2, 3].map(() => memberFromMnemonic(generateMnemonic(256)))); });
const chain: any = { treasury: async () => { throw new Error("x"); }, broadcast: async () => { throw new Error("x"); }, checkCard: async () => "x", txResult: async () => null, member: async () => { throw new Error("x"); }, newTreasury: async () => null };
const mk = (s: any) => createApp({ store: s, chain, demo: { keys: async () => ({ funder, bots: [b1, b2] }), rpc: "http://127.0.0.1:1" } });
const post = (a: any, p: string, b: unknown) => a.request(p, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.1" }, body: JSON.stringify(b) });

describe("F4 a funding attempt that errors after the money may have moved is not counted", () => {
  it("a visitor whose funding tx 'times out' can retry without limit; each retry can pay again", async () => {
    const s = store(), a = mk(s);
    const body = { address: judge.address, classicalPublicKey: toBase64(judge.classicalPublicKey) };
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await post(a, "/demo/start", body)).status); // limit is 3 per visitor
    expect(statuses, `fundDemo was called ${calls.fund} times`).toContain(429);
  }, 60000);
});

describe("F5 /demo/tamper has no limit", () => {
  it("one judge can write unlimited new records into the relay's storage", async () => {
    const s = store(), a = mk(s);
    const t = demoTreasuryKey([b1, b2], judge.classicalPublicKey);
    s.m.set(`demo:j:${judge.address}`, JSON.stringify({ judge: judge.address, classicalPublicKey: toBase64(judge.classicalPublicKey), treasury: t.address, fundTx: "x", createdAt: "x" }));
    s.m.set(`demo:t:${t.address}`, judge.address);
    let blocked = false;
    for (let i = 1; i <= 40 && !blocked; i++) {
      const r = await post(a, "/demo/tamper", { address: judge.address, change: "amount", uqor: String(i) }); // each value makes a new ~8 KB record
      if (r.status === 429) blocked = true;
    }
    const records = [...s.m.keys()].filter((k) => k.startsWith("p:")).length;
    expect(blocked, `no limit hit; ${records} stored proposal records from one visitor`).toBe(true);
  }, 120000);
});
