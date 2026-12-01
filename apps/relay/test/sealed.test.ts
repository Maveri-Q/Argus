// Relay rules for sealed proposals, with a fake chain (no network). The relay cannot read a sealed proposal,
// so these rules are all it can enforce: right treasury and transaction number, right sizes, the post-quantum
// round freezes at the threshold, round 2 waits for it, a reported hash must be on chain from this treasury, and
// every signature upload must be signed by that member's post-quantum key (signed uploads).
import { describe, it, expect, beforeEach } from "vitest";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import { generatePqcKeypair } from "@qorechain/sdk";
import { signUpload, type SealedProposal } from "@argus/core";
import { createApp, type Store } from "../src/app.ts";
import type { Chain, TreasuryOnChain } from "../src/chain.ts";

const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const OTHER = "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm";
const ID = "ab".repeat(32);
const HASH = "CD".repeat(32);

function memStore(): Store {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}

// Throwaway test keys, made fresh for each run. They hold nothing and are not on any chain.
const keys = [0, 1, 2].map(() => generatePqcKeypair());
const outsider = generatePqcKeypair();

function fakeChain(txs: Record<string, { code: number; rawLog: string; sender: string; sequence?: string }> = {}): Chain {
  const t: TreasuryOnChain = {
    address: TREASURY, accountNumber: 1n, sequence: 5n, pubkey: {} as any,
    memberClassicalKeys: [new Uint8Array(33), new Uint8Array(33), new Uint8Array(33)],
    memberPqKeys: keys.map((k) => k.publicKey),
    threshold: 2,
  };
  return {
    treasury: async (a) => { if (a !== TREASURY) throw new Error("not a treasury"); return t; },
    broadcast: async () => ({ status: 500, body: "not used" }),
    checkCard: async () => "",
    member: async () => { throw new Error("not used"); },
    newTreasury: async () => null,
    txResult: async (h) => txs[h] ?? null,
  };
}

const sealed = (o: Partial<{ treasury: string; sequence: string; id: string; v: number }> = {}) =>
  ({ sealed: { v: 1, treasury: TREASURY, sequence: "5", id: ID, envelope: "scrambled", ...o } });
const pqSig = toBase64(new Uint8Array(4627).fill(7));
const classicalSig = toBase64(new Uint8Array(64).fill(9));
const S = sealed().sealed as SealedProposal;
// A signature upload, signed by the member in that slot (or by `by`, to test refusals).
const up = (kind: "pq" | "classical", slot: number, sig: string, by = keys[slot]) =>
  ({ slot, signature: sig, auth: toBase64(signUpload(S, kind, slot, fromBase64(sig), by.secretKey)) });

let app: ReturnType<typeof createApp>;
const post = (path: string, body: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  app = createApp({ store: memStore(), chain: fakeChain({ [HASH]: { code: 0, rawLog: "", sender: TREASURY, sequence: "5" }, ["EF".repeat(32)]: { code: 0, rawLog: "", sender: OTHER, sequence: "5" }, ["AB".repeat(32)]: { code: 0, rawLog: "", sender: TREASURY, sequence: "4" }, ["BC".repeat(32)]: { code: 0, rawLog: "", sender: TREASURY, sequence: "5" } }) });
});

describe("sealed proposals on the relay", () => {
  it("stores a sealed proposal for the current transaction number", async () => {
    const r = await post("/sealed", sealed());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: ID });
    const rec = await (await app.request(`/proposals/${ID}`)).json();
    expect(rec.sealed.envelope).toBe("scrambled");
    expect(rec.proposal).toBeUndefined();
  });

  it("refuses a stale transaction number, a non-treasury and a malformed id", async () => {
    expect((await post("/sealed", sealed({ sequence: "4" }))).status).toBe(400);
    expect((await post("/sealed", sealed({ treasury: OTHER }))).status).toBe(400);
    expect((await post("/sealed", sealed({ id: "xyz" }))).status).toBe(400);
    expect((await post("/sealed", sealed({ v: 2 }))).status).toBe(400);
  });

  it("refuses signatures of the wrong size or for a member that does not exist", async () => {
    await post("/sealed", sealed());
    expect((await post(`/proposals/${ID}/pq`, up("pq", 0, classicalSig))).status).toBe(400);
    expect((await post(`/proposals/${ID}/pq`, up("pq", 3, pqSig, outsider))).status).toBe(400);
    expect((await post(`/proposals/${ID}/pq`, { slot: -1, signature: pqSig })).status).toBe(400);
  });

  it("refuses an upload that is unsigned, signed by an outsider, or signed by another member", async () => {
    await post("/sealed", sealed());
    expect((await post(`/proposals/${ID}/pq`, { slot: 0, signature: pqSig })).status).toBe(403);
    expect((await post(`/proposals/${ID}/pq`, up("pq", 0, pqSig, outsider))).status).toBe(403);
    expect((await post(`/proposals/${ID}/pq`, up("pq", 0, pqSig, keys[1]))).status).toBe(403);
    // A real member's upload cannot be reused for different signature bytes.
    const good = up("pq", 0, pqSig);
    expect((await post(`/proposals/${ID}/pq`, { ...good, signature: toBase64(new Uint8Array(4627).fill(8)) })).status).toBe(403);
    expect((await post(`/proposals/${ID}/pq`, good)).status).toBe(200);
  });

  it("does not open round 2 before the threshold", async () => {
    await post("/sealed", sealed());
    await post(`/proposals/${ID}/pq`, up("pq", 0, pqSig));
    expect((await post(`/proposals/${ID}/classical`, up("classical", 0, classicalSig))).status).toBe(409);
  });

  it("freezes the post-quantum signers at the threshold, then refuses more", async () => {
    await post("/sealed", sealed());
    await post(`/proposals/${ID}/pq`, up("pq", 2, pqSig));
    const r = await (await post(`/proposals/${ID}/pq`, up("pq", 0, pqSig))).json();
    expect(r.pqSlots).toEqual([0, 2]);
    // A third member (or an attacker) cannot change who round 2 is built from.
    expect((await post(`/proposals/${ID}/pq`, up("pq", 1, pqSig))).status).toBe(409);
    expect((await post(`/proposals/${ID}/classical`, up("classical", 0, classicalSig))).status).toBe(200);
  });

  it("records a broadcast only if the chain has it, from this treasury", async () => {
    await post("/sealed", sealed());
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: "00".repeat(32) })).status).toBe(404);
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: "EF".repeat(32) })).status).toBe(400);
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: "nothex" })).status).toBe(400);
    // An older transaction of the same treasury (another sequence) is not this proposal's.
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: "AB".repeat(32) })).status).toBe(400);
    const ok = await post(`/proposals/${ID}/broadcasted`, { hash: HASH.toLowerCase() });
    expect(ok.status).toBe(200);
    expect((await ok.json()).hash).toBe(HASH);
    // Once recorded, another hash cannot replace it; the same hash may report again.
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: "BC".repeat(32) })).status).toBe(409);
    expect((await post(`/proposals/${ID}/broadcasted`, { hash: HASH })).status).toBe(200);
  });

  it("will not broadcast a sealed proposal itself (it cannot build it)", async () => {
    await post("/sealed", sealed());
    expect((await post(`/proposals/${ID}/broadcast`, {})).status).toBeGreaterThanOrEqual(400);
  });
});
