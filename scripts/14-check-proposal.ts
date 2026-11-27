// Dev helper (TESTNET): run the phone's no-secret checks on a relay proposal from a laptop.
// Prints the 4 words and whether the chain's own reading of the bytes matches ours. Signs nothing.
// Usage: tsx scripts/14-check-proposal.ts <id> [relayUrl]
import { fromBase64 } from "@cosmjs/encoding";
import { ChainSocket, RelayClient, proposalFingerprint, checkWithChain, summaryFromBytes, describeIntent } from "../packages/argus-core/src/index.ts";

const [id, relayUrl = "http://localhost:8787"] = process.argv.slice(2);
if (!id) throw new Error("usage: tsx scripts/14-check-proposal.ts <id> [relayUrl]");
const rec = await new RelayClient(relayUrl).get(id);
const p = rec.proposal;
const body = fromBase64(p.bodyBytes), authInfo = fromBase64(p.authInfoBytes);
console.log("intent:", summaryFromBytes(body, authInfo).messages.map(describeIntent).join("; "));
console.log("words: ", proposalFingerprint(p).words.join(" "));
const chain = new ChainSocket();
try {
  const r = await checkWithChain(chain, p.chainId, body, authInfo);
  console.log("chain agrees:", r.ok, r.ok ? "" : r.problems);
} finally {
  chain.close();
}
