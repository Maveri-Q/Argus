// Setup proposals: a new treasury registers its member set from the members' phones. Throwaway keys, no network.
import { describe, it, expect } from "vitest";
import { Secp256k1, sha256 as cosmSha } from "@cosmjs/crypto";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { fromBase64, toBase64 } from "@cosmjs/encoding";
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { TxBody, AuthInfo, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { generatePqcKeypair } from "@qorechain/sdk";
import {
  planTreasury, buildSetupProposal, checkSetupProposal, setupId, setupSignBytes, setupSignDoc, verifySetupSignature,
  assembleSetup, setupMessage, isSetup, type MemberOnChain, type SetupProposal,
} from "../src/setup.ts";
import { MsgRegisterPQCMultisig } from "../src/proto/multisig.ts";

const CHAIN = "qorechain-diana";

async function person(seed: number) {
  const priv = cosmSha(new Uint8Array([seed, 1, 2, 3]));
  const kp = await Secp256k1.makeKeypair(priv);
  const classical = Secp256k1.compressPubkey(kp.pubkey);
  const address = pubkeyToAddress(encodeSecp256k1Pubkey(classical), "qor");
  const pq = generatePqcKeypair();
  return { priv, member: { address, classical, pq: pq.publicKey, problem: null } as MemberOnChain };
}
const people = await Promise.all([1, 2, 3].map(person));
const members = people.map((p) => p.member);

const make = (o: Partial<Parameters<typeof buildSetupProposal>[0]> = {}) =>
  buildSetupProposal({ chainId: CHAIN, members, threshold: 2, accountNumber: 77n, sequence: 0n, ...o });
const ordered = (p: SetupProposal) => p.setup.members.map((a) => members.find((m) => m.address === a)!);
const ctx = (p: SetupProposal, o: Partial<Parameters<typeof checkSetupProposal>[1]> = {}) =>
  ({ chainId: CHAIN, accountNumber: 77n, sequence: 0n, memberSetExists: false, members: ordered(p), ...o });

async function sign(p: SetupProposal, slot: number) {
  const who = people.find((x) => x.member.address === p.setup.members[slot])!;
  const w = await DirectSecp256k1Wallet.fromKey(who.priv, "qor");
  const { signature } = await w.signDirect(who.member.address, setupSignDoc(p));
  return fromBase64(signature.signature);
}

describe("setup proposals", () => {
  it("builds a setup that passes every check, with the members in multisig order", () => {
    const p = make();
    expect(isSetup(p)).toBe(true);
    expect(checkSetupProposal(p, ctx(p))).toEqual([]);
    expect(p.setup.members).toEqual(planTreasury(members, 2).key!.memberOrder);
    const m = MsgRegisterPQCMultisig.decode(TxBody.decode(fromBase64(p.bodyBytes)).messages[0].value);
    expect(m.sender).toBe(p.treasury);
    expect(m.publicKeys.map(toBase64)).toEqual(ordered(p).map((x) => toBase64(x.pq!)));
  });

  it("gives the same treasury whatever order the members are typed in", () => {
    expect(make({ members: [...members].reverse() }).treasury).toBe(make().treasury);
  });

  it("the id is the hash of exactly what each member signs", () => {
    const p = make();
    expect(setupId(p)).toBe(Buffer.from(cosmSha(setupSignBytes(p))).toString("hex"));
    expect(setupId(make({ signers: [1, 2] }))).not.toBe(setupId(p));
  });

  it("refuses members who have not joined, repeats, shared keys and bad thresholds", () => {
    const notJoined = { ...members[2], pq: null, problem: "has no post-quantum key on chain yet." };
    expect(planTreasury([members[0], members[1], notJoined], 2).problems.join()).toMatch(/no post-quantum key/);
    expect(planTreasury([members[0], members[0]], 2).problems.join()).toMatch(/listed twice/);
    expect(planTreasury([members[0], { ...members[1], pq: members[0].pq }], 2).problems.join()).toMatch(/same post-quantum key/);
    expect(planTreasury(members, 1).problems.join()).toMatch(/between 2 and 3/);
    expect(planTreasury(members, 4).problems.join()).toMatch(/between 2 and 3/);
    expect(planTreasury([members[0]], 2).problems.join()).toMatch(/at least 2/);
  });

  it("refuses a setup that registers a key the member does not hold", () => {
    const p = make();
    const stranger = generatePqcKeypair().publicKey;
    const fake = ordered(p).map((m, i) => (i === 1 ? { ...m, pq: stranger } : m));
    const body = TxBody.encode(TxBody.fromPartial({ messages: [setupMessage(p.treasury, fake, 2)], memo: "argus: register the treasury's post-quantum member set" })).finish();
    const bad = { ...p, bodyBytes: toBase64(body) };
    expect(checkSetupProposal(bad, ctx(bad)).join()).toMatch(/not the members' keys on chain/);
  });

  it("refuses a setup for a treasury these members do not make", async () => {
    const other = (await person(9)).member;
    const p = make();
    const swapped = { ...p, setup: { ...p.setup, members: planTreasury([members[0], members[1], other], 2).key!.memberOrder } };
    const c = ctx(p, { members: swapped.setup.members.map((a) => [...members, other].find((m) => m.address === a)!) });
    expect(checkSetupProposal(swapped, c).join()).toMatch(/different treasury address/);
  });

  it("refuses a different threshold in the message, extra messages, extensions and a big fee", () => {
    const p = make();
    const msg = (t: number) => setupMessage(p.treasury, ordered(p), t);
    const withBody = (b: Partial<TxBody>) => ({ ...p, bodyBytes: toBase64(TxBody.encode(TxBody.fromPartial({ messages: [msg(2)], memo: "x", ...b })).finish()) });
    expect(checkSetupProposal(withBody({ messages: [msg(1)] }), ctx(p)).join()).toMatch(/says 1 signatures/);
    expect(checkSetupProposal(withBody({ messages: [msg(2), msg(2)] }), ctx(p)).join()).toMatch(/exactly one message/);
    expect(checkSetupProposal(withBody({ extensionOptions: [{ typeUrl: "/x", value: new Uint8Array() }] }), ctx(p)).join()).toMatch(/extensions/);
    expect(checkSetupProposal(withBody({ timeoutHeight: 5n }), ctx(p)).join()).toMatch(/timeout/);
    const auth = AuthInfo.decode(fromBase64(p.authInfoBytes));
    auth.fee!.amount[0].amount = "5000000";
    expect(checkSetupProposal({ ...p, authInfoBytes: toBase64(AuthInfo.encode(auth).finish()) }, ctx(p)).join()).toMatch(/more than a setup needs/);
    const auth2 = AuthInfo.decode(fromBase64(p.authInfoBytes));
    auth2.fee!.granter = members[0].address;
    expect(checkSetupProposal({ ...p, authInfoBytes: toBase64(AuthInfo.encode(auth2).finish()) }, ctx(p)).join()).toMatch(/pays or grants/);
  });

  it("refuses the wrong chain, account, sequence, and a treasury already set up", () => {
    const p = make();
    expect(checkSetupProposal(p, ctx(p, { chainId: "other" })).join()).toMatch(/not other/);
    expect(checkSetupProposal(p, ctx(p, { accountNumber: 1n })).join()).toMatch(/account number/);
    expect(checkSetupProposal(p, ctx(p, { sequence: 3n })).join()).toMatch(/sequence/);
    expect(checkSetupProposal(p, ctx(p, { memberSetExists: true })).join()).toMatch(/already has/);
  });

  it("refuses a signer set that does not match the auth info", () => {
    const p = make();
    expect(checkSetupProposal({ ...p, classicalSigners: [1, 2] }, ctx(p)).join()).toMatch(/agreed signers/);
    expect(checkSetupProposal({ ...p, classicalSigners: [0] }, ctx(p)).join()).toMatch(/exactly 2 members/);
  });

  it("a member's phone signature verifies, a stranger's does not, and the tx assembles from the agreed set only", async () => {
    const p = make();
    const s0 = await sign(p, 0), s1 = await sign(p, 1), s2 = await sign(p, 2);
    expect(await verifySetupSignature(p, ordered(p)[0].classical!, s0)).toBe(true);
    expect(await verifySetupSignature(p, ordered(p)[1].classical!, s0)).toBe(false);
    expect(() => assembleSetup(p, new Map([[0, s0]]))).toThrow(/missing/);
    expect(() => assembleSetup(p, new Map([[0, s0], [1, s1], [2, s2]]))).toThrow(/outside the agreed set/);
    const tx = TxRaw.decode(assembleSetup(p, new Map([[0, s0], [1, s1]])));
    expect(toBase64(tx.bodyBytes)).toBe(p.bodyBytes);
    expect(tx.signatures).toHaveLength(1);
  });
});
