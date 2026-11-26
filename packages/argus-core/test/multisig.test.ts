import { describe, it, expect } from "vitest";
import {
  multisigSignBytes,
  multisigBitmap,
  multisigSigners,
  compactBitArray,
  multisigBodyB0,
  multisigAuthInfoA0,
  buildMultisigExtension,
  MULTISIG_SIG_TYPE_URL,
  HYBRID_SIG_TYPE_URL,
} from "../src/multisig.ts";
import { PQCMultisigSignature } from "../src/proto/multisig.ts";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";

const te = new TextEncoder();
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

// Mirrors Go TestPQCMultisigSignatureSigners (x/pqc/types/multisig_test.go).
describe("PQC multisig bitmap (Go: MultisigBitmap / Signers)", () => {
  it("0b101 of 3 -> members 0 and 2", () => {
    expect(multisigSigners(new Uint8Array([0b101]), 3)).toEqual([0, 2]);
  });
  it("refuses a bit at or beyond n", () => {
    expect(() => multisigSigners(new Uint8Array([0b1001]), 3)).toThrow();
  });
  it("refuses a padded bitmap (one encoding per signer set)", () => {
    expect(() => multisigSigners(new Uint8Array([0b101, 0]), 3)).toThrow();
  });
  it("members 8..15 live in the second byte", () => {
    expect(multisigSigners(new Uint8Array([0, 0b10]), 10)).toEqual([9]);
    expect([...multisigBitmap(10, [9, 0])]).toEqual([1, 0b10]);
  });
  it("refuses duplicates and out-of-range members", () => {
    expect(() => multisigBitmap(3, [0, 0])).toThrow();
    expect(() => multisigBitmap(3, [3])).toThrow();
  });
});

describe("Cosmos CompactBitArray is MSB-first (opposite of the PQC bitmap)", () => {
  it("members 0,1 of 3 -> 0b11000000, 3 extra bits", () => {
    const b = compactBitArray(3, [0, 1]);
    expect([...b.elems]).toEqual([0b11000000]);
    expect(b.extraBitsStored).toBe(3);
  });
  it("member 9 of 10 -> second byte bit 6", () => {
    expect([...compactBitArray(10, [9]).elems]).toEqual([0, 0b01000000]);
  });
});

describe("MultisigSignBytes (Go: types.MultisigSignBytes)", () => {
  const addr = new Uint8Array(20).fill(9);
  const sb = (chain: string, acc: bigint, seq: bigint, a: Uint8Array, b: string, au: string) =>
    multisigSignBytes(chain, acc, seq, a, te.encode(b), te.encode(au));

  it("hand-built layout", () => {
    const got = sb("qorechain-diana", 7n, 3n, addr, "body", "auth");
    const want =
      hex(te.encode("qorechain-pqc-multisig-v1")) +
      "000000000000000f" + hex(te.encode("qorechain-diana")) +
      "0000000000000007" +
      "0000000000000003" +
      "00000014" + "09".repeat(20) +
      "00000004" + hex(te.encode("body")) +
      "00000004" + hex(te.encode("auth"));
    expect(hex(got)).toBe(want);
  });

  // Mirrors Go TestMultisigSignBytesBinding.
  it("every bound field changes the bytes; length prefixes stop sliding", () => {
    const base = hex(sb("qorechain-diana", 7n, 3n, addr, "body", "auth"));
    const variants = [
      sb("qorechain-vladi", 7n, 3n, addr, "body", "auth"),
      sb("qorechain-diana", 8n, 3n, addr, "body", "auth"),
      sb("qorechain-diana", 7n, 4n, addr, "body", "auth"),
      sb("qorechain-diana", 7n, 3n, new Uint8Array(20).fill(8), "body", "auth"),
      sb("qorechain-diana", 7n, 3n, addr, "bodx", "auth"),
      sb("qorechain-diana", 7n, 3n, addr, "body", "autx"),
      sb("qorechain-diana", 7n, 3n, addr, "bodya", "uth"),
    ];
    for (const v of variants) expect(hex(v)).not.toBe(base);
  });
});

describe("B0 / A0", () => {
  const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: new Uint8Array([1, 2, 3]) };
  const other = { typeUrl: "/some.other.Ext", value: new Uint8Array([7]) };
  const body = (exts: { typeUrl: string; value: Uint8Array }[]): TxBody => ({
    messages: [msg],
    memo: "m",
    timeoutHeight: 0n,
    extensionOptions: exts,
    nonCriticalExtensionOptions: [],
  });

  it("strips only the hybrid and multisig extensions, keeps others in order", () => {
    const withPq = body([
      { typeUrl: MULTISIG_SIG_TYPE_URL, value: new Uint8Array([1]) },
      other,
      { typeUrl: HYBRID_SIG_TYPE_URL, value: new Uint8Array([2]) },
    ]);
    expect(hex(multisigBodyB0(withPq))).toBe(hex(TxBody.encode(body([other])).finish()));
  });

  it("A0 drops signer infos but keeps the fee", () => {
    const fee = { amount: [{ denom: "uqor", amount: "1" }], gasLimit: 5n, payer: "", granter: "" };
    const a = multisigAuthInfoA0({
      signerInfos: [{ sequence: 9n, publicKey: undefined, modeInfo: undefined }],
      fee,
    });
    const b = multisigAuthInfoA0({ signerInfos: [], fee });
    expect(hex(a)).toBe(hex(b));
    expect(a.length).toBeGreaterThan(0);
  });
});

describe("extension encoding", () => {
  it("round-trips, members ascending", () => {
    const s0 = new Uint8Array(4627).fill(1);
    const s2 = new Uint8Array(4627).fill(2);
    const any = buildMultisigExtension(3, new Map([[2, s2], [0, s0]]));
    expect(any.typeUrl).toBe(MULTISIG_SIG_TYPE_URL);
    const back = PQCMultisigSignature.decode(any.value);
    expect(back.algorithmId).toBe(1);
    expect([...back.bitmap]).toEqual([0b101]);
    expect(back.signatures[0][0]).toBe(1);
    expect(back.signatures[1][0]).toBe(2);
  });
  it("refuses a wrong-size signature", () => {
    expect(() => buildMultisigExtension(3, new Map([[0, new Uint8Array(10)]]))).toThrow();
  });
});
