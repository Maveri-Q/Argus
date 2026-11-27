// Byte-for-byte check against QoreChain's own Go code.
// test-vectors/multisig.json is written by test-vectors/go (which calls qorechain-core x/pqc/types).
// Here we rebuild every input with cosmjs-types and our own functions, and every byte must match.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import {
  multisigSignBytes,
  multisigBodyB0,
  multisigAuthInfoA0,
  multisigBitmap,
  multisigSigners,
  multisigMemberPossessionSignBytes,
  MULTISIG_SIGN_BYTES_DOMAIN,
  MULTISIG_SIG_TYPE_URL,
  HYBRID_SIG_TYPE_URL,
} from "../src/multisig.ts";

const V = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../test-vectors/multisig.json", import.meta.url)), "utf8"),
);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const anys = (xs?: any[] | null) => (xs ?? []).map((a) => ({ typeUrl: a.typeUrl, value: unhex(a.valueHex) }));
const coins = (xs?: any[] | null) => (xs ?? []).map((c) => ({ denom: c.denom, amount: c.amount }));

function buildBody(t: any): TxBody {
  return {
    messages: anys(t.messages ?? []),
    memo: t.memo ?? "",
    timeoutHeight: BigInt(t.timeoutHeight ?? 0),
    extensionOptions: anys(t.extensionOptions ?? []),
    nonCriticalExtensionOptions: anys(t.nonCriticalExtensionOptions ?? []),
  };
}
function buildAuthInfo(t: any): AuthInfo {
  return {
    signerInfos: (t.signerInfos ?? []).map((s: any) => ({
      publicKey: { typeUrl: s.pubKey.typeUrl, value: unhex(s.pubKey.valueHex) },
      modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
      sequence: BigInt(s.sequence),
    })),
    fee: {
      amount: coins(t.feeAmount),
      gasLimit: BigInt(t.gasLimit ?? 0),
      payer: t.payer ?? "",
      granter: t.granter ?? "",
    },
    tip: t.tip ? { amount: coins(t.tip.amount), tipper: t.tip.tipper } : undefined,
  };
}

describe(`Go vectors (qorechain-core ${V.qorechainCoreCommit.slice(0, 7)})`, () => {
  it("constants match the Go source", () => {
    expect(MULTISIG_SIGN_BYTES_DOMAIN).toBe(V.signBytesDomain);
    expect(MULTISIG_SIG_TYPE_URL).toBe(V.multisigSigTypeUrl);
    expect(HYBRID_SIG_TYPE_URL).toBe(V.hybridSigTypeUrl);
  });

  for (const c of V.signBytes) {
    describe(c.name, () => {
      const body = buildBody(c.tx);
      const auth = buildAuthInfo(c.tx);
      it("our TxBody / AuthInfo encoding equals Go's", () => {
        expect(hex(TxBody.encode(body).finish())).toBe(c.bodyHex);
        expect(hex(AuthInfo.encode(auth).finish())).toBe(c.authInfoHex);
      });
      it("B0, A0 and the sign bytes equal Go's (from our objects)", () => {
        const b0 = multisigBodyB0(body);
        const a0 = multisigAuthInfoA0(auth);
        expect(hex(b0)).toBe(c.b0Hex);
        expect(hex(a0)).toBe(c.a0Hex);
        const sb = multisigSignBytes(c.chainId, BigInt(c.accountNumber), BigInt(c.sequence), unhex(c.addressHex), b0, a0);
        expect(hex(sb)).toBe(c.signBytesHex);
      });
      it("B0 and A0 equal Go's after decoding Go's bytes (what a phone would do)", () => {
        expect(hex(multisigBodyB0(TxBody.decode(unhex(c.bodyHex))))).toBe(c.b0Hex);
        expect(hex(multisigAuthInfoA0(AuthInfo.decode(unhex(c.authInfoHex))))).toBe(c.a0Hex);
      });
    });
  }

  it("bitmaps match MultisigBitmap, including the refused inputs", () => {
    for (const b of V.bitmaps) {
      if (b.error) expect(() => multisigBitmap(b.n, b.members), JSON.stringify(b)).toThrow();
      else expect(hex(multisigBitmap(b.n, b.members)), JSON.stringify(b)).toBe(b.bitmapHex);
    }
  });

  it("signer lists match PQCMultisigSignature.Signers, including the refused bitmaps", () => {
    for (const s of V.signers) {
      if (s.error) expect(() => multisigSigners(unhex(s.bitmapHex), s.n), JSON.stringify(s)).toThrow();
      else expect(multisigSigners(unhex(s.bitmapHex), s.n), JSON.stringify(s)).toEqual(s.signers ?? []);
    }
  });

  it("member proof-of-possession bytes match MultisigMemberPossessionSignBytes", () => {
    for (const p of V.memberPossession) {
      expect(hex(multisigMemberPossessionSignBytes(p.chainId, p.algorithmId, p.account, unhex(p.pubHex)))).toBe(p.outHex);
    }
  });
});
