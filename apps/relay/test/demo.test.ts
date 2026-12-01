// Judge Mode guards on the relay, with no network: every check below runs before the relay talks to the chain.
// The full route (funding, member set, a bot co-signing, the attack) runs against the live testnet in
// scripts/21-judge-mode.ts run.
import { describe, it, expect, beforeAll } from "vitest";
import { toBase64 } from "@cosmjs/encoding";
import { generateMnemonic } from "@qorechain/sdk";
import { memberFromMnemonic, DEMO_LIMITS, type MemberKeys } from "@argus/core";
import { createApp, type Store } from "../src/app.ts";
import type { Chain } from "../src/chain.ts";

const noChain: Chain = {
  treasury: async () => { throw new Error("no chain in this test"); },
  broadcast: async () => { throw new Error("no chain in this test"); },
  checkCard: async () => "no chain in this test",
  member: async () => { throw new Error("no chain in this test"); },
  newTreasury: async () => null,
  txResult: async () => null,
};
const memStore = (): Store & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
};
let funder: MemberKeys, b1: MemberKeys, b2: MemberKeys, judge: MemberKeys, other: MemberKeys;
beforeAll(async () => {
  [funder, b1, b2, judge, other] = await Promise.all([0, 1, 2, 3, 4].map(() => memberFromMnemonic(generateMnemonic(256))));
});
const app = (store = memStore(), on = true) =>
  createApp({ store, chain: noChain, demo: { keys: async () => (on ? { funder, bots: [b1, b2] as [MemberKeys, MemberKeys] } : null), rpc: "http://127.0.0.1:1" } });
const post = (a: ReturnType<typeof app>, path: string, body: unknown, ip = "1.2.3.4") =>
  a.request(path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) });
const startBody = (m: MemberKeys) => ({ address: m.address, classicalPublicKey: toBase64(m.classicalPublicKey) });
const today = () => new Date().toISOString().slice(0, 10);

describe("Judge Mode guards", () => {
  it("is off (503) when the relay has no demo keys", async () => {
    const r = await post(app(memStore(), false), "/demo/start", startBody(judge));
    expect(r.status).toBe(503);
  });
  it("refuses a public key that does not belong to the address", async () => {
    const r = await post(app(), "/demo/start", { address: judge.address, classicalPublicKey: toBase64(other.classicalPublicKey) });
    expect(r.status).toBe(400);
  });
  it("refuses the bots and the funder as judges", async () => {
    for (const m of [b1, b2, funder]) expect((await post(app(), "/demo/start", startBody(m))).status).toBe(400);
  });
  it("limits each visitor per day", async () => {
    const s = memStore();
    s.m.set(`demo:ip:${today()}:1.2.3.4`, String(DEMO_LIMITS.perIpPerDay));
    const r = await post(app(s), "/demo/start", startBody(judge));
    expect(r.status).toBe(429);
    expect((await r.json() as any).error).toMatch(/limit/);
  });
  it("limits everyone together per day", async () => {
    const s = memStore();
    s.m.set(`demo:day:${today()}`, String(DEMO_LIMITS.perDay));
    const r = await post(app(s), "/demo/start", startBody(judge), "5.6.7.8");
    expect(r.status).toBe(429);
  });
  it("gives a judge who already started the same treasury again, without paying twice", async () => {
    const s = memStore();
    const rec = { judge: judge.address, classicalPublicKey: toBase64(judge.classicalPublicKey), treasury: "qor1x", fundTx: "AB", createdAt: "x" };
    s.m.set(`demo:j:${judge.address}`, JSON.stringify(rec));
    s.m.set(`demo:day:${today()}`, String(DEMO_LIMITS.perDay)); // even at the daily limit
    const r = await post(app(s), "/demo/start", startBody(judge));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(rec);
  });
  it("bots refuse to co-sign for a treasury that is not a demo treasury", async () => {
    const s = memStore();
    const id = "ab".repeat(32);
    s.m.set(`p:${id}`, JSON.stringify({ id, treasury: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", proposal: { classicalSigners: [0, 1] }, pq: {}, classical: {} }));
    const r = await post(app(s), `/demo/cosign/${id}`, {});
    expect(r.status).toBe(403);
  });
  it("tampering needs your own demo treasury first, and a known change", async () => {
    expect((await post(app(), "/demo/tamper", { address: judge.address, change: "recipient" })).status).toBe(404);
    expect((await post(app(), "/demo/tamper", { address: judge.address, change: "everything" })).status).toBe(400);
    expect((await post(app(), "/demo/tamper", { address: judge.address, change: "recipient", to: "0xabc" })).status).toBe(400);
  });
});
