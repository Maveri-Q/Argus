// The proof check on a real transaction (fixture saved from qorechain-diana): the two ML-DSA-87 signatures
// verify against the member keys from the chain, the Intent Lock matches, and any change to the bytes is caught.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fromBase64 } from "@cosmjs/encoding";
import { TxRaw, TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { proveTx } from "../src/proof.ts";

const f = JSON.parse(readFileSync(new URL("./fixtures/proof-tx.json", import.meta.url), "utf8"));
const members = { ...f.members, publicKeys: f.members.publicKeys.map(fromBase64) };
const o = { chainId: f.chainId, treasury: f.treasury, accountNumber: BigInt(f.accountNumber), sequence: BigInt(f.sequence), members };
const raw = fromBase64(f.tx);

describe("proof: check a real treasury transaction", () => {
  it("verifies both ML-DSA-87 signatures and the Intent Lock", () => {
    const r = proveTx(raw, o);
    expect(r.problems).toEqual([]);
    expect(r.kind).toBe("pq");
    expect(r.verified).toBe(2);
    expect(r.signers).toEqual([1, 2]);
    expect(r.intent).toContain("Pay 0.1 QOR");
  });
  it("wrong transaction number: the signatures no longer verify", () => {
    expect(proveTx(raw, { ...o, sequence: 3n }).problems.length).toBeGreaterThan(0);
  });
  it("wrong member keys: the signatures no longer verify", () => {
    const swapped = { ...members, publicKeys: [members.publicKeys[1], members.publicKeys[2], members.publicKeys[0]] };
    expect(proveTx(raw, { ...o, members: swapped }).problems.join(" ")).toMatch(/does not verify/);
  });
  it("a changed memo breaks every signature", () => {
    const tx = TxRaw.decode(raw);
    const body = TxBody.decode(tx.bodyBytes);
    body.memo = body.memo.replace("0.1", "9.1");
    const changed = TxRaw.encode({ ...tx, bodyBytes: TxBody.encode(body).finish() }).finish();
    const r = proveTx(changed, o);
    expect(r.verified).toBe(0);
    expect(r.problems.join(" ")).toMatch(/does not verify/);
  });
});
