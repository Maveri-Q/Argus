// False-alarm check on 51 real, normal Safe transactions from Ethereum mainnet (not hand-picked; see
// scripts/fetch-normal-safe-txs.mts). Argus may stop a normal transaction only for a reason it can name:
// an owner change (on purpose) or a delegatecall into a contract that is not one of Safe's own libraries.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { xraySafeTx, decodeMultiSend, SAFE_LIBS } from "../src/index.ts";

const f = JSON.parse(readFileSync(fileURLToPath(new URL("../../../fixtures/normal-safe-txs.json", import.meta.url)), "utf8"));
const ADMIN = ["addOwnerWithThreshold", "removeOwner", "changeThreshold", "swapOwner"];

describe("false alarms on real normal Safe transactions", () => {
  it("has at least 50 real transactions", () => expect(f.items.length).toBeGreaterThanOrEqual(50));

  it("official MultiSend batches are unpacked, never stopped just for being a delegatecall", () => {
    const batches = f.items.filter((i: any) => SAFE_LIBS[i.safeTx.to]?.kind.startsWith("MultiSend"));
    expect(batches.length).toBeGreaterThan(10);
    for (const b of batches) {
      const x = xraySafeTx(b.safeTx);
      expect(x.english[0]).toMatch(/^Batch of \d+ calls? through Safe's official MultiSend/);
      expect(x.flags.map((fl) => fl.title)).not.toContain("Delegatecall");
      expect(decodeMultiSend(b.safeTx.data).length).toBeGreaterThan(0);
    }
  });

  it("no normal transaction is DO NOT SIGN; the owner changes are REVIEW, with the same CRITICAL friction", () => {
    const xs = f.items.map((it: any) => xraySafeTx(it.safeTx));
    expect(xs.filter((x: any) => x.verdict === "DO NOT SIGN")).toHaveLength(0);
    const review = xs.filter((x: any) => x.verdict === "REVIEW");
    expect(review.length).toBe(6);
    for (const x of review) expect(x.flags.some((fl: any) => fl.level === "CRITICAL" && fl.control)).toBe(true);
  });

  it("every DO NOT SIGN has a named reason: owner change or delegatecall into a non-Safe contract", () => {
    for (const it of f.items) {
      const x = xraySafeTx(it.safeTx);
      if (x.verdict !== "DO NOT SIGN") continue;
      const crit = x.flags.filter((fl) => fl.level === "CRITICAL").map((fl) => fl.title);
      const ok = crit.every((t) => ADMIN.some((a) => t.endsWith(`Admin call: ${a}`)) || t === "Delegatecall");
      expect(ok, `${it.hash}: ${crit.join(", ")}`).toBe(true);
    }
  });

  it("plain ETH and token transfers are never stopped", () => {
    for (const it of f.items.filter((i: any) => i.safeTx.operation === 0 && (i.safeTx.data === "0x" || i.safeTx.data.startsWith("0xa9059cbb"))))
      expect(xraySafeTx(it.safeTx).verdict).not.toBe("DO NOT SIGN");
  });
});
