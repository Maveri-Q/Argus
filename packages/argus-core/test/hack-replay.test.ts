// Hack Replay: the real Safe transactions from Bybit, WazirX and Radiant (bytes fetched from mainnet
// nodes by scripts/fetch-hack-fixtures.mts). Argus must say DO NOT SIGN for every one.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { xraySafeTx, safeTxFromCalldata } from "../src/safe-xray.ts";

const dir = fileURLToPath(new URL("../../../fixtures/hacks/", import.meta.url));
const fixtures = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(dir + f, "utf8")));

describe("hack replay: real attack payloads", () => {
  it("has the four recorded attack transactions", () => {
    expect(fixtures.map((f) => f.id).sort()).toEqual(["bybit-2025-02-21", "radiant-2024-10-16-arbitrum", "radiant-2024-10-16-bsc", "wazirx-2024-07-18"]);
  });
  for (const f of fixtures)
    it(`${f.name}: DO NOT SIGN`, () => {
      expect(f.safeTransactions.length).toBeGreaterThan(0);
      for (const t of f.safeTransactions) {
        const x = xraySafeTx(t);
        expect(x.verdict).toBe("DO NOT SIGN");
        expect(x.flags.some((fl) => fl.level === "CRITICAL")).toBe(true);
      }
    });

  it("Bybit and WazirX are caught by the delegatecall rule, Radiant by transferOwnership", () => {
    const by = (id: string) => xraySafeTx(fixtures.find((f) => f.id === id).safeTransactions[0]).flags.map((f) => f.title);
    expect(by("bybit-2025-02-21")).toContain("Delegatecall");
    expect(by("wazirx-2024-07-18")).toContain("Delegatecall");
    expect(by("radiant-2024-10-16-arbitrum")).toContain("Admin call: transferOwnership");
    expect(by("radiant-2024-10-16-bsc")).toContain("Admin call: transferOwnership");
  });

  it("raw execTransaction calldata gives the same fields as the fixture", () => {
    const f = fixtures.find((x) => x.id === "bybit-2025-02-21");
    const t = safeTxFromCalldata(f.tx.input, f.tx.to);
    expect(t.to.toLowerCase()).toBe(f.safeTransactions[0].to);
    expect(t.operation).toBe(1);
    expect(t.data).toBe(f.safeTransactions[0].data);
  });
});

describe("safe x-ray rules", () => {
  const USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
  const PAYEE = "0x1111111111111111111111111111111111111111";
  const transfer = "0xa9059cbb" + PAYEE.slice(2).padStart(64, "0") + (1000n).toString(16).padStart(64, "0");
  const base = { to: USDT, value: "0", data: transfer, operation: 0 };

  it("a plain USDT transfer to a known payee looks routine", () => {
    const x = xraySafeTx(base, [USDT, PAYEE]);
    expect(x.verdict).toBe("LOOKS ROUTINE");
    expect(x.english[0]).toContain("transfer(");
  });
  it("the same transfer as a delegatecall is DO NOT SIGN", () => {
    expect(xraySafeTx({ ...base, operation: 1 }, [USDT, PAYEE]).verdict).toBe("DO NOT SIGN");
  });
  it("unknown payee: check carefully", () => {
    const x = xraySafeTx(base, [USDT]);
    expect(x.verdict).toBe("CHECK CAREFULLY");
    expect(x.flags.map((f) => f.title)).toContain("Recipient not on your trusted list");
  });
  it("unlimited approve is HIGH: check carefully, not stop", () => {
    const d = "0x095ea7b3" + PAYEE.slice(2).padStart(64, "0") + "f".repeat(64);
    const x = xraySafeTx({ ...base, data: d }, [USDT, PAYEE]);
    expect(x.flags.find((f) => f.title === "Unlimited approval")?.level).toBe("HIGH");
    expect(x.verdict).toBe("CHECK CAREFULLY");
  });
  it("swapOwner on the Safe itself is critical", () => {
    const SAFE = "0x2222222222222222222222222222222222222222";
    const d = "0xe318b52b" + [PAYEE, PAYEE, PAYEE].map((a) => a.slice(2).padStart(64, "0")).join("");
    const x = xraySafeTx({ safe: SAFE, to: SAFE, value: "0", data: d, operation: 0 });
    expect(x.flags.find((f) => f.title === "Changes who controls the wallet: swapOwner")?.level).toBe("CRITICAL");
    expect(x.verdict).toBe("REVIEW");
  });
  it("delegatecall to any non-Safe contract is DO NOT SIGN, even one on the trusted list", () => {
    const LIB = "0x3333333333333333333333333333333333333333";
    expect(xraySafeTx({ to: LIB, value: "0", data: "0x", operation: 1 }, [LIB]).verdict).toBe("DO NOT SIGN");
    expect(xraySafeTx({ to: LIB, value: "0", data: "0x", operation: 1 }).verdict).toBe("DO NOT SIGN");
  });
  it("unknown function is high", () => {
    expect(xraySafeTx({ ...base, data: "0xdeadbeef" }, [USDT]).flags.map((f) => f.title)).toContain("Unknown function");
  });
  it("a Safe owner change on the Safe itself is critical", () => {
    const SAFE = "0x2222222222222222222222222222222222222222";
    const d = "0x0d582f13" + PAYEE.slice(2).padStart(64, "0") + (1n).toString(16).padStart(64, "0"); // addOwnerWithThreshold
    const x = xraySafeTx({ safe: SAFE, to: SAFE, value: "0", data: d, operation: 0 });
    expect(x.flags.find((f) => f.title === "Changes who controls the wallet: addOwnerWithThreshold")?.level).toBe("CRITICAL");
    // threshold 1 here: one key alone would control the Safe, so it stays DO NOT SIGN
    expect(x.flags.map((f) => f.title)).toContain("Leaves one signer in control");
    expect(x.verdict).toBe("DO NOT SIGN");
    expect(x.english[0]).toContain("the Safe itself");
  });
  it("a gas refund is high", () => {
    expect(xraySafeTx({ ...base, gasPrice: "1", refundReceiver: PAYEE }, [USDT, PAYEE]).flags.map((f) => f.title)).toContain("Gas refund set");
  });
  it("operation 2 is critical", () => {
    expect(xraySafeTx({ ...base, operation: 2 }, [USDT, PAYEE]).verdict).toBe("DO NOT SIGN");
  });
});
