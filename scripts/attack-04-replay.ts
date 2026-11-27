// Attack lab 4 - replay (TESTNET): send the exact signed bytes of the Day 1 transaction again
// (fixtures/chain-txs/4C77110C.json, already in block 10813460). The treasury's sequence has moved on,
// so the old signatures are for the wrong sequence. Expected: refused. No keys needed.
import { readFileSync } from "node:fs";
import { fromBase64 } from "@cosmjs/encoding";
import { expectRefused } from "./lib/attack.ts";

const old = JSON.parse(readFileSync(new URL("../fixtures/chain-txs/4C77110C.json", import.meta.url), "utf8"));
console.log(`replaying tx ${old.hash} (originally in block ${old.height})`);
await expectRefused("replay", fromBase64(old.txBase64));
