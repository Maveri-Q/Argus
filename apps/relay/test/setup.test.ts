// Relay rules for setups (a new treasury registers its member set), with a fake chain and throwaway keys.
import { describe, it, expect, beforeEach } from "vitest";
import { Secp256k1, sha256 } from "@cosmjs/crypto";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { fromBase64, toBase64 } from "@cosmjs/encoding";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { generatePqcKeypair } from "@qorechain/sdk";
import { buildSetupProposal, setupId, setupSignDoc, signRoomJoin, planTreasury, type MemberOnChain, type MemberKeys, type SetupProposal } from "@argus/core";
import { createApp, type Store } from "../src/app.ts";
import type { Chain } from "../src/chain.ts";

async function person(seed: number) {
  const priv = sha256(new Uint8Array([seed, 9, 9]));
  const classical = Secp256k1.compressPubkey((await Secp256k1.makeKeypair(priv)).pubkey);
  const address = pubkeyToAddress(encodeSecp256k1Pubkey(classical), "qor");
  const pq = generatePqcKeypair();
  const keys = { address, classicalPublicKey: classical, classicalPrivateKey: priv, pqPublicKey: pq.publicKey, pqSecretKey: pq.secretKey } as MemberKeys;
  return { priv, keys, member: { address, classical, pq: pq.publicKey, problem: null } as MemberOnChain };
}
const people = await Promise.all([1, 2, 3].map(person));
const members = people.map((p) => p.member);

function memStore(): Store {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
}

let funded = true, memberSetExists = false, onChain = members;
const chain: Chain = {
  treasury: async () => { throw new Error("no member set"); },
  broadcast: async () => ({ status: 200, body: JSON.stringify({ tx_response: { txhash: "AB".repeat(32), code: 0, raw_log: "" } }) }),
  checkCard: async () => "",
  txResult: async () => null,
  member: async (a) => onChain.find((m) => m.address === a) ?? { address: a, classical: null, pq: null, problem: "has no QOR yet" },
  newTreasury: async () => (funded ? { accountNumber: 41n, sequence: 0n, memberSetExists } : null),
};

let app: ReturnType<typeof createApp>;
const post = (path: string, body?: unknown) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const make = () => buildSetupProposal({ chainId: "qorechain-diana", members, threshold: 2, accountNumber: 41n, sequence: 0n });
async function sig(p: SetupProposal, slot: number) {
  const who = people.find((x) => x.member.address === p.setup.members[slot])!;
  const { signature } = await (await DirectSecp256k1Wallet.fromKey(who.priv, "qor")).signDirect(who.member.address, setupSignDoc(p));
  return signature.signature;
}

beforeEach(() => {
  funded = true; memberSetExists = false; onChain = members;
  app = createApp({ store: memStore(), chain });
});

describe("setups on the relay", () => {
  it("stores a setup that matches the chain, under the hash of its sign doc", async () => {
    const p = make();
    const r = await post("/setups", { proposal: p });
    expect(r.status).toBe(200);
    expect((await r.json()).id).toBe(setupId(p));
    const list = await (await app.request(`/treasuries/${p.treasury}/proposals`)).json();
    expect(list.map((x: any) => x.id)).toEqual([setupId(p)]);
  });

  it("refuses a treasury with no QOR, one already set up, and a member who has not joined", async () => {
    const p = make();
    funded = false;
    expect(((await (await post("/setups", { proposal: p })).json()).error)).toMatch(/no QOR yet/);
    funded = true; memberSetExists = true;
    expect(((await (await post("/setups", { proposal: p })).json()).error)).toMatch(/already has a post-quantum member set/);
    memberSetExists = false; onChain = members.map((m, i) => (i === 0 ? { ...m, pq: null, problem: "has no post-quantum key on chain yet." } : m));
    expect(((await (await post("/setups", { proposal: p })).json()).error)).toMatch(/no post-quantum key/);
  });

  it("refuses a setup whose keys are not the members' keys on chain", async () => {
    const p = make();
    onChain = members.map((m, i) => (i === 1 ? { ...m, pq: generatePqcKeypair().publicKey } : m));
    expect(((await (await post("/setups", { proposal: p })).json()).error)).toMatch(/not the members' keys on chain/);
  });

  it("takes only the agreed members' signatures, checks each, and builds the tx when all are in", async () => {
    const p = make();
    const { id } = await (await post("/setups", { proposal: p })).json();
    expect((await post(`/proposals/${id}/pq`, { slot: 0, signature: toBase64(new Uint8Array(4627)) })).status).toBe(409);
    expect(((await (await post(`/proposals/${id}/classical`, { slot: 2, signature: await sig(p, 2) })).json()).error)).toMatch(/not one of the agreed signers/);
    expect(((await (await post(`/proposals/${id}/classical`, { slot: 0, signature: await sig(p, 1) })).json()).error)).toMatch(/does not verify/);
    expect((await (await post(`/proposals/${id}/classical`, { slot: 0, signature: await sig(p, 0) })).json()).ready).toBe(false);
    expect((await post(`/proposals/${id}/broadcast`)).status).toBe(409);
    expect((await (await post(`/proposals/${id}/classical`, { slot: 1, signature: await sig(p, 1) })).json()).ready).toBe(true);
    const rec = await (await app.request(`/proposals/${id}`)).json();
    expect(fromBase64(rec.txBytes).length).toBeGreaterThan(0);
    expect((await (await post(`/proposals/${id}/broadcast`)).json()).code).toBe(0);
  });
});

describe("invite rooms on the relay", () => {
  const join = (id: string, i: number, by = people[i].keys) =>
    post(`/rooms/${id}/join`, { address: people[i].member.address, signature: toBase64(signRoomJoin("qorechain-diana", id, by)) });

  it("members add themselves with their own key; the organiser closes the list and the treasury is the members' own", async () => {
    const { id, key } = await (await post("/rooms")).json();
    for (const i of [0, 1, 2]) expect((await join(id, i)).status).toBe(200);
    expect((await join(id, 1)).status).toBe(200); // joining twice is fine
    const room = await (await app.request(`/rooms/${id}`)).json();
    expect(room.members).toEqual(members.map((m) => m.address));
    expect(room.keyHash).toBeUndefined();
    const closed = await (await post(`/rooms/${id}/close`, { key, threshold: 2 })).json();
    expect(closed.plan.treasury).toBe(planTreasury(members, 2).key!.address);
    expect(closed.plan.threshold).toBe(2);
  });

  it("refuses a join signed by someone else, a member who has not joined Argus, and a stranger closing the list", async () => {
    const { id, key } = await (await post("/rooms")).json();
    expect((await join(id, 0, people[1].keys)).status).toBe(403);
    onChain = members.map((m, i) => (i === 2 ? { ...m, pq: null, problem: "has no post-quantum key on chain yet." } : m));
    expect(((await (await join(id, 2)).json()).error)).toMatch(/no post-quantum key/);
    onChain = members;
    await join(id, 0); await join(id, 1);
    expect((await post(`/rooms/${id}/close`, { key: "00".repeat(32), threshold: 2 })).status).toBe(403);
    expect(((await (await post(`/rooms/${id}/close`, { key, threshold: 3 })).json()).error)).toMatch(/between 2 and 2/);
    expect((await post(`/rooms/${id}/close`, { key, threshold: 2 })).status).toBe(200);
    expect((await join(id, 2)).status).toBe(409);
  });
});
