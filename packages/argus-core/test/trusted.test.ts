// Trusted lists: the built-in automation list and the team's own list. Real transactions where possible.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeFunctionData, parseAbi } from "viem";
import { xraySafeTx, parseTrustedList, KNOWN_AUTOMATION, type SafeTx } from "../src/index.ts";

const load = (p: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../../fixtures/${p}`, import.meta.url)), "utf8"));
const normal = load("normal-safe-txs.json");
const DFS = "0x6e7dede13e011eee74e0c731a06c158377fc1cae";
const SAFE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";
const EVE = "0x3333333333333333333333333333333333333333";
const OLD = "0x4444444444444444444444444444444444444444";
const abi = parseAbi([
  "function addOwnerWithThreshold(address owner, uint256 _threshold)",
  "function swapOwner(address prevOwner, address oldOwner, address newOwner)",
  "function changeThreshold(uint256 _threshold)",
]);
const self = (data: `0x${string}`): SafeTx => ({ safe: SAFE, to: SAFE, value: "0", data, operation: 0 });

describe("built-in automation list", () => {
  it("the real DeFi Saver delegatecall is CHECK CAREFULLY, not routine and not DO NOT SIGN", () => {
    const t = normal.items.find((i: any) => i.safeTx.to === DFS);
    expect(t).toBeTruthy();
    const x = xraySafeTx(t.safeTx);
    expect(x.verdict).toBe("CHECK CAREFULLY");
    expect(x.flags.map((f) => f.title)).toContain("Delegatecall into DeFi Saver RecipeExecutor");
    expect(x.english[0]).toMatch(/DeFi Saver RecipeExecutor v1\.0\.7/);
  });

  it("any other function on the same address is still DO NOT SIGN", () => {
    const x = xraySafeTx({ safe: SAFE, to: DFS, value: "0", data: "0xdeadbeef", operation: 1 });
    expect(x.verdict).toBe("DO NOT SIGN");
  });

  it("a team's own list never makes an unknown delegatecall acceptable", () => {
    const x = xraySafeTx({ safe: SAFE, to: EVE, value: "0", data: "0x0c2c8750", operation: 1 }, [EVE]);
    expect(x.verdict).toBe("DO NOT SIGN");
  });

  it("every built-in entry names at least one source and a check date", () => {
    for (const [a, e] of Object.entries(KNOWN_AUTOMATION)) {
      expect(a).toMatch(/^0x[0-9a-f]{40}$/);
      expect(e.sources.length).toBeGreaterThan(0);
      expect(e.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("team's trusted list", () => {
  it("adding a trusted owner is CHECK CAREFULLY; adding an unknown one is REVIEW, still CRITICAL (typed phrase)", () => {
    const add = self(encodeFunctionData({ abi, functionName: "addOwnerWithThreshold", args: [BOB, 2n] }));
    expect(xraySafeTx(add, [BOB]).verdict).toBe("CHECK CAREFULLY");
    expect(xraySafeTx(add, [EVE]).verdict).toBe("REVIEW");
    const x = xraySafeTx(add);
    expect(x.verdict).toBe("REVIEW");
    expect(x.flags.some((f) => f.level === "CRITICAL" && f.control)).toBe(true);
  });

  it("an owner change run inside the Safe by a delegatecall stays DO NOT SIGN", () => {
    const add = { ...self(encodeFunctionData({ abi, functionName: "addOwnerWithThreshold", args: [BOB, 2n] })), operation: 1 };
    expect(xraySafeTx(add, [BOB]).verdict).toBe("DO NOT SIGN");
  });

  it("a threshold change above 1 is REVIEW", () => {
    expect(xraySafeTx(self(encodeFunctionData({ abi, functionName: "changeThreshold", args: [2n] }))).verdict).toBe("REVIEW");
  });

  it("swapOwner checks the NEW owner, not the old one", () => {
    const swap = self(encodeFunctionData({ abi, functionName: "swapOwner", args: ["0x0000000000000000000000000000000000000001", OLD, EVE] }));
    expect(xraySafeTx(swap, [OLD]).verdict).toBe("REVIEW");
    expect(xraySafeTx(swap, [EVE]).verdict).toBe("CHECK CAREFULLY");
  });

  it("a drop to 1 signer stays DO NOT SIGN whatever the list says", () => {
    const t = self(encodeFunctionData({ abi, functionName: "changeThreshold", args: [1n] }));
    expect(xraySafeTx(t, [SAFE, BOB]).verdict).toBe("DO NOT SIGN");
  });

  it("an owner change on another contract (not the Safe itself) is not softened", () => {
    const add = { ...self(encodeFunctionData({ abi, functionName: "addOwnerWithThreshold", args: [BOB, 2n] })), to: EVE };
    expect(xraySafeTx(add, [BOB, EVE]).verdict).toBe("DO NOT SIGN");
  });

  it("the 4 real hacks are still DO NOT SIGN, even with every address in them trusted", () => {
    const files = readdirSync(fileURLToPath(new URL("../../../fixtures/hacks", import.meta.url))).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(4);
    for (const f of files) {
      const h = load(`hacks/${f}`);
      expect(h.safeTransactions.length).toBeGreaterThan(0);
      for (const t of h.safeTransactions) {
        const j = JSON.stringify(t);
        const all = [...(j.match(/0x[0-9a-fA-F]{40}/g) ?? []), ...[...j.matchAll(/000000000000000000000000([0-9a-fA-F]{40})/g)].map((m) => "0x" + m[1])];
        expect(xraySafeTx(t, all).verdict, f).toBe("DO NOT SIGN");
      }
    }
  });

  it("parses one address per line, with a name, and reports bad lines", () => {
    const { entries, problems } = parseTrustedList(`# our team\n${BOB.toUpperCase().replace("0X", "0x")} Bob (ops)\n\nnot an address\n${BOB}\n${EVE}`);
    expect(entries).toEqual([{ address: BOB, name: "Bob (ops)" }, { address: EVE, name: "(no name)" }]);
    expect(problems).toHaveLength(2);
  });
});
