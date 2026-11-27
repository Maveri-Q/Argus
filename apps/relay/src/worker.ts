// The relay on Cloudflare. Every request goes to one Durable Object ("main"), so there is exactly one
// copy of the relay and its storage is strongly consistent: no lost signatures from two phones at once.
// Storage holds only public data (unsigned tx bytes and signatures).
import { DurableObject } from "cloudflare:workers";
import { createApp, type Store } from "./app.ts";
import { liveChain } from "./chain.ts";

interface Env {
  RELAY: DurableObjectNamespace<RelayObject>;
  ALLOWED_ORIGINS?: string; // comma-separated; unset = any origin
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
    this.app = createApp({ store, chain: liveChain(), origins: origins?.length ? origins : undefined });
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
