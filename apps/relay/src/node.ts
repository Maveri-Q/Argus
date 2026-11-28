// Run the relay locally: pnpm --filter @argus/relay dev  (http://localhost:8787)
// Data is kept in apps/relay/.data/ as one JSON file per key (gitignored).
import { serve } from "@hono/node-server";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Store } from "./app.ts";
import { liveChain } from "./chain.ts";
import { memberFromMnemonic, DEFAULT_RPC_HTTP } from "@argus/core";

const DIR = join(import.meta.dirname, "..", ".data");
mkdirSync(DIR, { recursive: true });
const file = (k: string) => join(DIR, encodeURIComponent(k) + ".json");
const store: Store = {
  async get(k) {
    return existsSync(file(k)) ? readFileSync(file(k), "utf8") : null;
  },
  async put(k, v) {
    writeFileSync(file(k), v);
  },
};

const port = Number(process.env.PORT ?? 8787);
// Judge Mode (DEMO ONLY): uses secrets/demo.json if it exists (made by scripts/21-judge-mode.ts setup).
const DEMO = join(import.meta.dirname, "..", "..", "..", "secrets", "demo.json");
const demoKeys = existsSync(DEMO)
  ? (() => {
      const d = JSON.parse(readFileSync(DEMO, "utf8"));
      const k = Promise.all([d.funder, d.bot1, d.bot2].map(memberFromMnemonic)).then(([funder, b1, b2]) => ({ funder, bots: [b1, b2] as [typeof b1, typeof b2] }));
      return () => k;
    })()
  : async () => null;
serve({ fetch: createApp({ store, chain: liveChain(), demo: { keys: demoKeys, rpc: DEFAULT_RPC_HTTP } }).fetch, port, hostname: "0.0.0.0" });
if (existsSync(DEMO)) console.log("Judge Mode on (secrets/demo.json)");
console.log(`argus relay on http://localhost:${port}`);
