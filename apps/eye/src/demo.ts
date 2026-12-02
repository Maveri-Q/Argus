// Judge Mode (DEMO ONLY). The judge's test key is kept UNENCRYPTED in this browser, on purpose: it is a
// throwaway testnet key that holds a few cents of test QOR, and a passphrase would slow a stranger down.
// A real member key is never stored like this (see vault.ts).
export interface DemoState {
  mnemonic: string;
  treasury?: string;
  funder?: string;
}
const KEY = "argus-eye-demo";

export function loadDemo(): DemoState | null {
  try {
    const s = localStorage.getItem(KEY);
    return s ? (JSON.parse(s) as DemoState) : null;
  } catch {
    return null;
  }
}
export function saveDemo(d: DemoState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* private mode: the demo lasts for this visit only */
  }
}
export function clearDemo() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing stored */
  }
}

export async function demoPost(relay: string, path: string, body?: unknown): Promise<any> {
  let r: Response;
  try {
    r = await fetch(relay.replace(/\/$/, "") + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  } catch {
    throw new Error("Cannot reach the Argus relay. Check your connection. An ad blocker may be blocking it.");
  }
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `The relay answered HTTP ${r.status}.`);
  return j;
}

/** What a bot said about a proposal, shown on the review screen. Kept for this visit only. */
export const botNotes = new Map<string, {
  signed: boolean;
  reasons: string[];
  attack?: { proposer: number; otherBot: number; change: string; checksPassed: boolean; checkRefusals: string[] };
}>();

/** Shown after any Judge Mode error, so a judge always has something else to try. */
export const DASHBOARD_URL = "https://argus-dashboard.argus-qday.workers.dev";
export const FALLBACK_URL = `${DASHBOARD_URL}/#/xray`;
export const FALLBACK = "Meanwhile, try Hack Replay: the real Bybit, WazirX and Radiant transactions, checked by Argus (argus-dashboard.argus-qday.workers.dev, Safe X-Ray & Hack Replay).";
