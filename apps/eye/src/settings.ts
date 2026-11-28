// Per-phone settings. Not secret. The node URL lets a member use their own QoreChain node.
import { DEFAULT_RPC_WS } from "@argus/core";

export const CHAIN_ID = "qorechain-diana";
export const EXPLORER = "https://explore.qore.network";

// The current treasury (alice, dave, carol). The first one was retired on 28 Nov after bob lost his phone.
export const DEFAULT_TREASURY = "qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz";
const RETIRED_TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";

export interface Settings {
  relay: string;
  node: string;
  treasury: string; // the treasury this phone proposes payments for
  demo?: { funder: string }; // Judge Mode only; never saved
}
const KEY = "argus-eye-settings";
const DEFAULTS: Settings = {
  relay: import.meta.env.VITE_RELAY_URL ?? `${location.protocol}//${location.hostname}:8787`,
  node: DEFAULT_RPC_WS,
  treasury: DEFAULT_TREASURY,
};

export function loadSettings(): Settings {
  try {
    const s: Settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    // A phone that saved the retired treasury moves to the current one (same members, minus bob, plus dave).
    if (s.treasury === RETIRED_TREASURY) s.treasury = DEFAULT_TREASURY;
    return s;
  } catch {
    return DEFAULTS;
  }
}
export function saveSettings(s: Settings) {
  try {
    const { demo: _demo, ...keep } = s;
    localStorage.setItem(KEY, JSON.stringify(keep));
  } catch {
    /* private mode: settings last for this visit only */
  }
}
export const isDefaultNode = (s: Settings) => s.node === DEFAULT_RPC_WS;
