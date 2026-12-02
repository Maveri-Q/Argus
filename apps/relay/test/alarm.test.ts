// Team Tamper Alarm on the relay, with a fake chain (no network). Only a member's own post-quantum key can raise
// an alarm on a proposal, for that proposal and treasury, now. Throwaway keys, made fresh for each run.
import { describe, it, expect, beforeEach } from "vitest";
import { generatePqcKeypair } from "@qorechain/sdk";
import { signAlarm } from "@argus/core";
import { createApp, type Store } from "../src/app.ts";
import type { Chain, TreasuryOnChain } from "../src/chain.ts";

const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const ID = "ab".repeat(32);
const keys = [0, 1, 2].map(() => generatePqcKeypair());
const outsider = generatePqcKeypair();

function memStore(): Store {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}
const t: TreasuryOnChain = {
  address: TREASURY, accountNumber: 1n, sequence: 5n, pubkey: {} as any,
  memberClassicalKeys: [new Uint8Array(33), new Uint8Array(33), new Uint8Array(33)],
  memberPqKeys: keys.map((k) => k.publicKey), threshold: 2,
};
const chain: Chain = {
  treasury: async (a) => { if (a !== TREASURY) throw new Error("not a treasury"); return t; },
  broadcast: async () => ({ status: 500, body: "not used" }), checkCard: async () => "",
  member: async () => { throw new Error("not used"); }, newTreasury: async () => null, txResult: async () => null,
};

let app: ReturnType<typeof createApp>, store: Store;
const alarm = (o: any = {}, by = keys[1]) => signAlarm({
  chainId: "qorechain-diana", treasury: TREASURY, proposalId: ID, slot: 1, reporter: "qor1x",
  reasons: ["Member 1's signature does not match these bytes."], ...o,
}, by.secretKey);
const post = (body: unknown, id = ID) =>
  app.request(`/proposals/${id}/alarms`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(async () => {
  store = memStore();
  app = createApp({ store, chain });
  await store.put(`p:${ID}`, JSON.stringify({ id: ID, treasury: TREASURY, sequence: "5", createdAt: "x", pq: {}, classical: {} }));
  await store.put(`t:${TREASURY}`, JSON.stringify([ID]));
});

describe("tamper alarms on the relay", () => {
  it("takes a member's signed alarm and shows it on the proposal and in the list", async () => {
    const r = await post({ alarm: alarm() });
    expect(r.status).toBe(200);
    const rec = await (await app.request(`/proposals/${ID}`)).json();
    expect(rec.alarms["1"].reasons[0]).toContain("does not match");
    const list = await (await app.request(`/treasuries/${TREASURY}/proposals`)).json();
    expect(list[0].alarms).toBe(1);
  });
  it("refuses an alarm signed by someone else", async () => {
    expect((await post({ alarm: alarm({}, outsider) })).status).toBe(403);
    expect((await post({ alarm: alarm({}, keys[2]) })).status).toBe(403); // member 3 cannot speak for member 2
  });
  it("refuses an alarm changed after signing", async () => {
    expect((await post({ alarm: { ...alarm(), reasons: ["something else"] } })).status).toBe(403);
  });
  it("refuses an alarm for another proposal, treasury, chain or time", async () => {
    expect((await post({ alarm: alarm({ proposalId: "cd".repeat(32) }) })).status).toBe(400);
    expect((await post({ alarm: alarm({ treasury: "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm" }) })).status).toBe(400);
    expect((await post({ alarm: alarm({ chainId: "other" }) })).status).toBe(400);
    expect((await post({ alarm: alarm({ createdAt: "2020-01-01T00:00:00.000Z" }) })).status).toBe(400);
  });
  it("refuses a bad slot, no reasons, or an unknown proposal", async () => {
    expect((await post({ alarm: alarm({ slot: 7 }) })).status).toBe(400);
    expect((await post({ alarm: alarm({ reasons: [] }) })).status).toBe(400);
    expect((await post({ alarm: alarm() }, "ef".repeat(32))).status).toBe(404);
    expect((await post({})).status).toBe(400);
  });
  it("one alarm per member: a second one replaces the first", async () => {
    await post({ alarm: alarm() });
    await post({ alarm: alarm({ reasons: ["The chain reads this transaction differently: amount"] }) });
    await post({ alarm: alarm({ slot: 0 }, keys[0]) });
    const rec = await (await app.request(`/proposals/${ID}`)).json();
    expect(Object.keys(rec.alarms).length).toBe(2);
    expect(rec.alarms["1"].reasons[0]).toContain("chain reads");
  });
});
