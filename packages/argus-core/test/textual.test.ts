// Our prediction of the chain's textual lines vs the chain's real answers (fixtures/textual, recorded from
// rpc-testnet over the WebSocket by scripts/11-textual-check.ts --record).
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { fromBase64 } from "@cosmjs/encoding";
import { expectedScreens, compareScreens, formatInt, formatCoinsTextual, formatBytes, hashOfRawBytes } from "../src/textual.ts";

const DIR = fileURLToPath(new URL("../../../fixtures/textual/", import.meta.url));
const fixtures = readdirSync(DIR).map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")));

describe("predicted lines equal the chain's, line for line", () => {
  it("has the recorded fixtures", () => expect(fixtures.length).toBeGreaterThanOrEqual(13));
  for (const fx of fixtures) {
    it(fx.name, () => {
      const exp = expectedScreens(fx.chainId, fromBase64(fx.bodyBytes), fromBase64(fx.authInfoBytes));
      expect(compareScreens(exp, fx.screens)).toEqual([]);
    });
  }
});

describe("a lying node is caught", () => {
  const fx = fixtures.find((f) => f.name === "real tx 4C77110C")!;
  const exp = () => expectedScreens(fx.chainId, fromBase64(fx.bodyBytes), fromBase64(fx.authInfoBytes));
  const lie = (edit: (s: any[]) => void) => {
    const s = structuredClone(fx.screens);
    edit(s);
    return compareScreens(exp(), s);
  };
  it("changed recipient", () => {
    const d = lie((s) => (s.find((x: any) => x.title === "To address").content = "qor1attacker"));
    expect(d.length).toBe(1);
    expect(d[0]).toContain("qor1attacker");
  });
  it("changed amount", () => expect(lie((s) => (s.find((x: any) => x.title === "Amount").content = "1'000 qor")).length).toBe(1));
  it("node rendered other bytes (hash differs)", () => expect(lie((s) => (s.find((x: any) => x.title === "Hash of raw bytes").content = "00".repeat(32))).length).toBe(1));
  it("hidden extra line", () => expect(lie((s) => s.splice(5, 0, { title: "Note", content: "x", indent: 2, expert: true })).length).toBeGreaterThan(0));
  it("line removed", () => expect(lie((s) => s.splice(6, 1)).length).toBeGreaterThan(0));
  it("expert flag flipped", () => expect(lie((s) => (s[0].expert = true)).length).toBe(1));
});

describe("formatting rules (cosmossdk.io/math, x/tx textual)", () => {
  it("formatInt", () => {
    expect(formatInt("0")).toBe("0");
    expect(formatInt("999")).toBe("999");
    expect(formatInt("1000")).toBe("1'000");
    expect(formatInt("1234567")).toBe("1'234'567");
    expect(formatInt("-12345")).toBe("-12'345");
  });
  it("coins", () => {
    expect(formatCoinsTextual([])).toBe("zero");
    expect(formatCoinsTextual([{ denom: "uqor", amount: "1000000" }])).toBe("1 qor");
    expect(formatCoinsTextual([{ denom: "uqor", amount: "1234567890123" }])).toBe("1'234'567.890123 qor");
    expect(formatCoinsTextual([{ denom: "uqor", amount: "0" }])).toBe("0 qor");
  });
  it("bytes", () => {
    expect(formatBytes(new Uint8Array([1, 2, 3]))).toBe("0102 03");
    expect(formatBytes(new Uint8Array(36)).startsWith("SHA-256=")).toBe(true);
  });
  it("hash of raw bytes covers lengths and both parts", () => {
    expect(hashOfRawBytes(new Uint8Array([1]), new Uint8Array([2]))).not.toBe(hashOfRawBytes(new Uint8Array([1, 2]), new Uint8Array([])));
  });
});
