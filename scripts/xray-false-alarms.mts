// Runs the Safe X-Ray on fixtures/normal-safe-txs.json and counts how many normal transactions it would
// stop (DO NOT SIGN). Two runs:
//   1. Built-in lists only (Safe's own libraries + the verified automation list). No team list, so every
//      unknown contract gets at least a MEDIUM note: the honest default for a team that has not set up its list.
//   2. Best case for a team list: every address that appears in the transaction is on the team's list (as if
//      the team had added its payees, contracts and new owners at setup). This is NOT measured from real teams.
//      The same treatment is applied to the 4 real hacks, to show it does not let them through.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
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

// Every address in the transaction: the 0x… fields, plus every ABI word that holds an address (12 zero bytes, then 20).
const everyAddress = (t: any): string[] => {
  const j = JSON.stringify(t);
  const direct = j.match(/0x[0-9a-fA-F]{40}/g) ?? [];
  const words = [...j.matchAll(/000000000000000000000000([0-9a-fA-F]{40})/g)].map((m) => "0x" + m[1]);
  // Addresses inside a MultiSend batch are packed (not padded), so read them from the decoded batch.
  const inner = t.operation === 1 && SAFE_LIBS[t.to?.toLowerCase()]?.kind.startsWith("MultiSend")
    ? decodeMultiSend(t.data).flatMap((c) => everyAddress({ safe: t.safe, ...c })) : [];
  return [...new Set([...direct, ...words, ...inner].map((x: string) => x.toLowerCase()))];
};
const best = f.items.map((it: any) => xraySafeTx(it.safeTx, everyAddress(it.safeTx)));
const bestBy = best.reduce((m: any, x: any) => ((m[x.verdict] = (m[x.verdict] ?? 0) + 1), m), {});
console.log("\nwith a full team list (best case):", bestBy);
best.forEach((x: any, i: number) => x.verdict === "DO NOT SIGN" && console.log(`  still DO NOT SIGN: ${x.flags.filter((fl: any) => fl.level === "CRITICAL").map((fl: any) => fl.title).join("; ")}  ${f.items[i].source}`));
const hacks = readdirSync("fixtures/hacks").filter((x) => x.endsWith(".json")).map((x) => JSON.parse(readFileSync(`fixtures/hacks/${x}`, "utf8")));
const hacksStopped = hacks.filter((h) => h.safeTransactions.every((t: any) => xraySafeTx(t, everyAddress(t)).verdict === "DO NOT SIGN")).length;
console.log(`hacks, with every address in them trusted: DO NOT SIGN for ${hacksStopped} of ${hacks.length}`);
writeFileSync("fixtures/normal-safe-txs.results.json", JSON.stringify({ generatedBy: "scripts/xray-false-alarms.mts", total: rows.length, verdicts: by("verdict"), kinds: by("kind"), withFullTeamList: { verdicts: bestBy, hacksStillStopped: `${hacksStopped} of ${hacks.length}` }, rows }, null, 2) + "\n");
