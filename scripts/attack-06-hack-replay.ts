// Attack lab 6 - Hack Replay: Argus's Safe X-Ray on the real Bybit, WazirX and Radiant transactions
// (bytes from mainnet, fixtures/hacks). Every one must get DO NOT SIGN. Read-only, no keys.
import { readFileSync, readdirSync } from "node:fs";
import { xraySafeTx } from "../packages/argus-core/src/index.ts";

const dir = new URL("../fixtures/hacks/", import.meta.url);
let caught = 0, total = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
  const h = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  for (const t of h.safeTransactions) {
    total++;
    const x = xraySafeTx(t);
    if (x.verdict === "DO NOT SIGN") caught++;
    console.log(`${h.name.padEnd(28)} ${x.verdict.padEnd(15)} ${x.flags.filter((f) => f.level === "CRITICAL").map((f) => f.title).join(", ")}`);
  }
}
console.log(`\nArgus says DO NOT SIGN for ${caught} of ${total} real attack transactions.`);
process.exitCode = caught === total ? 0 : 1;
