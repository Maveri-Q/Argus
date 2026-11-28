// The relay on Cloudflare. Every request goes to one Durable Object ("main"), so there is exactly one
// copy of the relay and its storage is strongly consistent: no lost signatures from two phones at once.
// Storage holds only public data (unsigned tx bytes and signatures).
import { DurableObject } from "cloudflare:workers";
import { createApp, type Store } from "./app.ts";
import { liveChain } from "./chain.ts";
import { memberFromMnemonic, DEFAULT_RPC_HTTP } from "@argus/core";
import type { DemoKeys } from "./demo.ts";

interface Env {
  RELAY: DurableObjectNamespace<RelayObject>;
  ALLOWED_ORIGINS?: string; // comma-separated; unset = any origin
  // Judge Mode (DEMO ONLY): testnet keys, set with `wrangler secret put`. Unset = Judge Mode off.
  DEMO_FUNDER_MNEMONIC?: string;
  DEMO_BOT1_MNEMONIC?: string;
  DEMO_BOT2_MNEMONIC?: string;
}

export class RelayObject extends DurableObject<Env> {
  private app;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const store: Store = {
      get: async (k) => (await ctx.storage.get<string>(k)) ?? null,
      put: (k, v) => ctx.storage.put(k, v),
    };
    const origins = env.ALLOWED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
    let demoKeys: Promise<DemoKeys | null> | null = null;
    const keys = () => (demoKeys ??= env.DEMO_FUNDER_MNEMONIC && env.DEMO_BOT1_MNEMONIC && env.DEMO_BOT2_MNEMONIC
      ? Promise.all([env.DEMO_FUNDER_MNEMONIC, env.DEMO_BOT1_MNEMONIC, env.DEMO_BOT2_MNEMONIC].map(memberFromMnemonic)).then(([funder, b1, b2]) => ({ funder, bots: [b1, b2] as [typeof b1, typeof b2] }))
      : Promise.resolve(null));
    this.app = createApp({ store, chain: liveChain(), origins: origins?.length ? origins : undefined, demo: { keys, rpc: DEFAULT_RPC_HTTP } });
  }
  fetch(req: Request) {
    return this.app.fetch(req);
  }
}

export default {
  fetch(req: Request, env: Env) {
    return env.RELAY.get(env.RELAY.idFromName("main")).fetch(req);
  },
} satisfies ExportedHandler<Env>;
