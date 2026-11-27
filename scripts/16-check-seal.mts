// Read-only check that a proposal can be sealed to every member right now: the relay's cards must match the
// ML-KEM keys and ML-DSA keys the chain holds. Needs no secrets and sends nothing. Run: npx tsx scripts/16-check-seal.mts
import { ChainSocket, DEFAULT_RPC_WS, fetchMemberSet, fetchKemKey, sealRecipients, RelayClient } from "../packages/argus-core/src/index.ts";

const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const relay = new RelayClient(process.env.RELAY_URL ?? "https://argus-relay.argus-qday.workers.dev");
const c = new ChainSocket(DEFAULT_RPC_WS);
try {
  const ms = await fetchMemberSet(c, TREASURY);
  if (!ms) throw new Error("no member set on chain");
  const infos = await Promise.all(ms.members.map(async (address, i) => ({
    address,
    pqPublicKey: ms.publicKeys[i],
    kem: await fetchKemKey(c, address),
    card: (await relay.card(address).catch(() => null))?.card ?? null,
  })));
  infos.forEach((m, i) => console.log(`member ${i + 1} ${m.address}: KEM key on chain ${m.kem ? `yes (height ${m.kem.registeredHeight})` : "NO"}, card on relay ${m.card ? "yes" : "NO"}`));
  const { recipients, problems } = sealRecipients("qorechain-diana", infos);
  console.log(problems.length ? `CANNOT SEAL: ${problems.join("; ")}` : `OK: ${recipients.length} of ${ms.members.length} members checked against the chain. Sealing will work.`);
  if (problems.length) process.exitCode = 1;
} finally {
  c.close();
}
