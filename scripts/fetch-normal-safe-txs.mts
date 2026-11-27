// False-alarm check for the Safe X-Ray. Collects real, successful Safe execTransaction calls from Ethereum
// mainnet with no hand-picking: (1) the most recent ones, walking back from the latest block;
// (2) owner/threshold changes, found by Safe's own events (AddedOwner, RemovedOwner, ChangedThreshold),
// because they are rare in a random sample. Writes fixtures/normal-safe-txs.json. Read-only.
// Run: npx tsx scripts/fetch-normal-safe-txs.mts [recentCount] [ownerChangeCount]
import { writeFileSync } from "node:fs";
import { keccak256, toBytes, type Hex } from "viem";
import { rpc } from "./lib/evm-fetch.ts";
import { safeTxFromCalldata } from "../packages/argus-core/src/safe-xray.ts";

const [RECENT = "45", OWNER = "6"] = process.argv.slice(2);
const want = Number(RECENT), wantOwner = Number(OWNER);
const hex = (n: number) => "0x" + n.toString(16);
const latest = parseInt(await rpc("ethereum", "eth_blockNumber", []), 16);

type Item = { hash: string; block: number; time: string; safe: string; how: string; safeTx: ReturnType<typeof safeTxFromCalldata>; source: string };
const items: Item[] = [];
const seen = new Set<string>();

async function add(tx: any, time: string, how: string) {
  if (seen.has(tx.hash) || !tx.input?.startsWith("0x6a761202")) return false;
  const rc = await rpc("ethereum", "eth_getTransactionReceipt", [tx.hash]);
  if (rc?.status !== "0x1") return false;
  let safeTx;
  try { safeTx = safeTxFromCalldata(tx.input, tx.to.toLowerCase()); } catch { return false; }
  seen.add(tx.hash);
  items.push({ hash: tx.hash, block: parseInt(tx.blockNumber, 16), time, safe: tx.to.toLowerCase(), how, safeTx: { ...safeTx, to: safeTx.to.toLowerCase() }, source: `https://etherscan.io/tx/${tx.hash}` });
  return true;
}

// (1) most recent
let b = latest, recent = 0;
while (recent < want) {
  const blk = await rpc("ethereum", "eth_getBlockByNumber", [hex(b), true]);
  const time = new Date(parseInt(blk.timestamp, 16) * 1000).toISOString();
  for (const tx of blk.transactions) if (recent < want && tx.to && (await add(tx, time, "recent"))) recent++;
  b--;
}
const recentFrom = b + 1;
console.log(`recent: ${recent} Safe txs in blocks ${recentFrom}..${latest}`);

// (2) owner / threshold changes from events, newest first, 100-block windows (free event-search limit)
const topics = ["AddedOwner(address)", "RemovedOwner(address)", "ChangedThreshold(uint256)"].map((e) => keccak256(toBytes(e)));
let owner = 0, to = latest;
for (let w = 0; w < 600 && owner < wantOwner; w++, to -= 100) {
  const logs = await rpc("ethereum-logs", "eth_getLogs", [{ fromBlock: hex(to - 99), toBlock: hex(to), topics: [topics] }]).catch((e) => (console.log(`  window ${to}: ${e.message.slice(0, 80)}`), []));
  for (const l of logs.reverse()) {
    if (owner >= wantOwner) break;
    const tx = await rpc("ethereum", "eth_getTransactionByHash", [l.transactionHash]);
    if (!tx || tx.to?.toLowerCase() !== l.address.toLowerCase()) continue; // only direct calls on the Safe that changed
    const blk = await rpc("ethereum", "eth_getBlockByNumber", [tx.blockNumber, false]);
    if (await add(tx, new Date(parseInt(blk.timestamp, 16) * 1000).toISOString(), "owner-change event")) owner++;
  }
}
console.log(`owner/threshold changes: ${owner}`);

writeFileSync("fixtures/normal-safe-txs.json", JSON.stringify({
  what: "Real, successful Safe execTransaction calls on Ethereum mainnet, for the X-Ray false-alarm check. Not hand-picked.",
  method: `'recent': every direct execTransaction in blocks ${recentFrom}..${latest} until ${want} were found. 'owner-change event': newest txs that emitted AddedOwner/RemovedOwner/ChangedThreshold on the Safe they called.`,
  fetched: new Date().toISOString(),
  rpc: "https://ethereum-rpc.publicnode.com (blocks, txs), https://eth.drpc.org (event search)",
  items,
}, null, 2) + "\n");
