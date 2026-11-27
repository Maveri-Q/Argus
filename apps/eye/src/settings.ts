// Per-phone settings. Not secret. The node URL lets a member use their own QoreChain node.
import { DEFAULT_RPC_WS } from "@argus/core";

export const CHAIN_ID = "qorechain-diana";
export const EXPLORER = "https://explore.qore.network";

export interface Settings {
  relay: string;
  node: string;
}
const KEY = "argus-eye-settings";
const DEFAULTS: Settings = {
  relay: import.meta.env.VITE_RELAY_URL ?? `${location.protocol}//${location.hostname}:8787`,
  node: DEFAULT_RPC_WS,
};

export function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}
export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: settings last for this visit only */
  }
}
export const isDefaultNode = (s: Settings) => s.node === DEFAULT_RPC_WS;
