// Run the relay locally: pnpm --filter @argus/relay dev  (http://localhost:8787)
// Data is kept in apps/relay/.data/ as one JSON file per key (gitignored).
import { serve } from "@hono/node-server";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Store } from "./app.ts";
import { liveChain } from "./chain.ts";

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
serve({ fetch: createApp({ store, chain: liveChain() }).fetch, port, hostname: "0.0.0.0" });
console.log(`argus relay on http://localhost:${port}`);
