// Runs the Safe X-Ray on fixtures/normal-safe-txs.json and counts how many normal transactions it would
// stop (DO NOT SIGN). No address book is given, so every unknown contract gets at least a MEDIUM note:
// that is the honest default for a signer who has not told Argus who they trust.
import { readFileSync, writeFileSync } from "node:fs";
import { xraySafeTx, decodeMultiSend, SAFE_LIBS } from "../packages/argus-core/src/index.ts";

const ADMIN = new Set(["0x0d582f13", "0xf8dc5dd9", "0x694e80c3", "0xe318b52b"]); // addOwnerWithThreshold, removeOwner, changeThreshold, swapOwner
const f = JSON.parse(readFileSync("fixtures/normal-safe-txs.json", "utf8"));

function kind(t: any): string {
  const lib = SAFE_LIBS[t.to];
  const sel = t.data.slice(0, 10);
  if (t.operation === 1 && lib && lib.kind.startsWith("MultiSend")) {
    const inner = decodeMultiSend(t.data);
    return inner.some((c) => c.to.toLowerCase() === t.safe && ADMIN.has(c.data.slice(0, 10))) ? "owner/threshold change (in a batch)" : "MultiSend batch";
  }
  if (t.operation === 1) return lib ? `delegatecall: ${lib.kind}` : "delegatecall: other contract";
  if (t.to === t.safe && ADMIN.has(sel)) return "owner/threshold change";
  if (t.data === "0x") return "ETH transfer";
  if (sel === "0xa9059cbb") return "token transfer";
  return "other contract call";
}

const rows = f.items.map((it: any) => {
  const x = xraySafeTx(it.safeTx);
  return { hash: it.hash, source: it.source, how: it.how, kind: kind(it.safeTx), verdict: x.verdict, flags: x.flags.map((fl) => `${fl.level} ${fl.title}`) };
});
const by = (k: string) => rows.reduce((m: any, r: any) => ((m[r[k]] = (m[r[k]] ?? 0) + 1), m), {});
console.log("kinds:", by("kind"));
console.log("verdicts:", by("verdict"));
const stopped = rows.filter((r: any) => r.verdict === "DO NOT SIGN");
console.log(`\nDO NOT SIGN on ${stopped.length} of ${rows.length} normal transactions:`);
for (const r of stopped) console.log(`  ${r.kind.padEnd(36)} ${r.flags.filter((x: string) => x.startsWith("CRITICAL")).join("; ")}  ${r.source}`);
writeFileSync("fixtures/normal-safe-txs.results.json", JSON.stringify({ generatedBy: "scripts/xray-false-alarms.mts", total: rows.length, verdicts: by("verdict"), kinds: by("kind"), rows }, null, 2) + "\n");
