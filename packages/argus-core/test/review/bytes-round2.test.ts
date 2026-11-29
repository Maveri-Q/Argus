// Bytes review: approveRound2 signs SIGN_MODE_DIRECT without looking at whether the review passed.
import { describe, it, expect } from "vitest";
import { generatePqcKeypair } from "@qorechain/sdk";
import { toBase64, fromBase64 } from "@cosmjs/encoding";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { RelayClient, approveRound2, signRound1, finalBodyBytes, type Review, type MemberKeys } from "../../src/index.ts";
import { fixture } from "./bytes-helpers.ts";

describe("review: approveRound2 honours a failed review", () => {
  it("does not give the classical signature when the review has refusals", async () => {
    const { ms, p } = await fixture();
    const pq = ms.map(() => generatePqcKeypair());
    const sigs = new Map([0, 1].map((s) => [s, signRound1(p, pq[s].secretKey)] as const));
    const fb = finalBodyBytes(p, 3, sigs);
    const id = "x".repeat(8);
    const posted: any[] = [];
    const record: any = { id, createdAt: "", pq: {}, classical: {}, finalBody: toBase64(fb) };
    const relay = new RelayClient("http://relay.invalid", async (url, init) => {
      if (init.method === "POST") {
        posted.push([url, JSON.parse(String(init.body))]);
        return new Response("{}", { status: 200 });
      }
      return new Response(JSON.stringify(record), { status: 200 });
    });
    const me: MemberKeys = {
      address: pubkeyToAddress(encodeSecp256k1Pubkey(ms[0].pub), "qor"),
      classicalPublicKey: ms[0].pub,
      classicalPrivateKey: ms[0].priv,
      pqPublicKey: pq[0].publicKey,
      pqSecretKey: pq[0].secretKey,
    };
    // A review that FAILED: the chain read the transaction differently (or Cross-Check failed, or the key
    // on chain is not ours). App.tsx goes straight to round 2 when alreadySignedRound1 is true, whatever r.ok says.
    const r = {
      ok: false,
      refusals: ["The chain reads this transaction differently: line 5: ..."],
      proposal: p,
      record,
      slot: 0,
      memberSet: { threshold: 2, algorithmId: 1, publicKeys: pq.map((k) => k.publicKey), members: [], version: "1" },
      inRound2Set: true,
      sealed: false,
    } as unknown as Review;
    await expect(approveRound2(r, me, relay)).rejects.toThrow();
    expect(posted.length).toBe(0); // nothing signed, nothing posted
    expect(fromBase64(toBase64(fb)).length).toBeGreaterThan(0);
  }, 60000);
});
