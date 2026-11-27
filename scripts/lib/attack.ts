// Shared by the attack-lab scripts: send bytes the chain should refuse, and report what it said.
import { simulate, broadcastAndWait } from "./multisig-tx.ts";

export async function expectRefused(label: string, txBytes: Uint8Array) {
  const sim = await simulate(txBytes);
  console.log(`[${label}] simulate: ${sim.ok ? `accepted (gas ${sim.gasUsed}); simulate skips some signature checks, so broadcast decides` : `REFUSED - ${sim.error}`}`);
  const res = await broadcastAndWait(txBytes);
  if (res.code === 0) {
    console.log(`[${label}] broadcast: ACCEPTED in block ${res.height}  <-- PROBLEM ${res.hash}`);
    process.exitCode = 1;
  } else {
    console.log(`[${label}] broadcast: REFUSED code ${res.code} - ${res.rawLog}`);
    console.log(`[${label}] hash of refused bytes (not in any block): ${res.hash}`);
  }
  return res;
}
