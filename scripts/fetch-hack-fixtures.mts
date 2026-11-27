// Builds fixtures/hacks/*.json from public mainnet nodes (read-only). Every byte comes from the chain;
// the human-written parts (what the UI showed, sources) are kept in the SOURCES list below with URLs.
// Run: npx tsx scripts/fetch-hack-fixtures.mts
import { writeFileSync, mkdirSync } from "node:fs";
import { decodeFunctionData, decodeAbiParameters, parseAbi, type Hex } from "viem";
import { rpc } from "./lib/evm-fetch.ts";

const SAFE = parseAbi(["function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)"]);

const SOURCES = [
  {
    id: "bybit-2025-02-21",
    name: "Bybit",
    chain: "ethereum",
    hash: "0x46deef0f52e3a983b67abf4714448a41dd7ffd6d32d32da69d62081c68ad7882",
    loss: "$1.43 billion", lossSource: "https://rekt.news/bybit-rekt",
    shown: "Signers saw a routine transfer from the cold wallet in the Safe web app, whose code had been tampered with.",
    sources: ["https://rekt.news/bybit-rekt", "https://etherscan.io/tx/0x46deef0f52e3a983b67abf4714448a41dd7ffd6d32d32da69d62081c68ad7882"],
  },
  {
    id: "wazirx-2024-07-18",
    name: "WazirX",
    chain: "ethereum",
    hash: "0x48164d3adbab78c2cb9876f6e17f88e321097fcd14cadd57556866e4ef3e185d",
    loss: "$235 million", lossSource: "https://rekt.news/wazirx-rekt",
    shown: "Signers saw what looked like a normal USDT transfer in the custody provider's interface (rekt.news, Halborn).",
    sources: ["https://rekt.news/wazirx-rekt", "https://www.halborn.com/blog/post/explained-the-wazirx-hack-july-2024", "https://etherscan.io/tx/0x48164d3adbab78c2cb9876f6e17f88e321097fcd14cadd57556866e4ef3e185d"],
  },
  {
    id: "radiant-2024-10-16-arbitrum",
    name: "Radiant Capital (Arbitrum)",
    chain: "arbitrum",
    hash: "0x7856552db409fe51e17339ab1e0e1ce9c85d68bf0f4de4c110fc4e372ea02fb1",
    loss: "over $53 million (all chains)", lossSource: "https://rekt.news/radiant-capital-rekt2",
    shown: "Malware showed normal transaction data in the Safe front end while hardware wallets signed the malicious transaction (Halborn).",
    sources: ["https://rekt.news/radiant-capital-rekt2", "https://www.halborn.com/blog/post/explained-the-radiant-capital-hack-october-2024", "https://arbiscan.io/tx/0x7856552db409fe51e17339ab1e0e1ce9c85d68bf0f4de4c110fc4e372ea02fb1"],
  },
  {
    id: "radiant-2024-10-16-bsc",
    name: "Radiant Capital (BSC)",
    chain: "bsc",
    hash: "0xd97b93f633aee356d992b49193e60a571b8c466bf46aaf072368f975dc11841c",
    loss: "over $53 million (all chains)", lossSource: "https://rekt.news/radiant-capital-rekt2",
    shown: "Same method as on Arbitrum (Halborn).",
    sources: ["https://rekt.news/radiant-capital-rekt2", "https://bscscan.com/tx/0xd97b93f633aee356d992b49193e60a571b8c466bf46aaf072368f975dc11841c"],
  },
];

/** Find Safe execTransaction calls: the tx itself, or items of an (address[], bytes[]) batch. */
function findSafeCalls(to: string, input: Hex): { safe: string; call: Hex }[] {
  if (input.startsWith("0x6a761202")) return [{ safe: to, call: input }];
  try {
    const [targets, datas] = decodeAbiParameters([{ type: "address[]" }, { type: "bytes[]" }], ("0x" + input.slice(10)) as Hex);
    return targets.map((t, i) => ({ safe: t.toLowerCase(), call: datas[i] })).filter((x) => x.call.startsWith("0x6a761202"));
  } catch {
    return [];
  }
}

mkdirSync("fixtures/hacks", { recursive: true });
for (const s of SOURCES) {
  const tx = await rpc(s.chain, "eth_getTransactionByHash", [s.hash]);
  if (!tx) throw new Error(`${s.id}: not found`);
  const blk = await rpc(s.chain, "eth_getBlockByNumber", [tx.blockNumber, false]);
  const calls = findSafeCalls(tx.to.toLowerCase(), tx.input).map(({ safe, call }) => {
    const a = decodeFunctionData({ abi: SAFE, data: call }).args;
    return { safe, to: a[0].toLowerCase(), value: a[1].toString(), data: a[2], operation: a[3], safeTxGas: a[4].toString(), baseGas: a[5].toString(), gasPrice: a[6].toString(), gasToken: a[7], refundReceiver: a[8], signatureBytes: (a[9].length - 2) / 2 };
  });
  const out = {
    ...s,
    fetched: { at: new Date().toISOString().slice(0, 10), rpc: "public node, eth_getTransactionByHash" },
    tx: { from: tx.from, to: tx.to, block: parseInt(tx.blockNumber, 16), time: new Date(parseInt(blk.timestamp, 16) * 1000).toISOString(), input: tx.input },
    safeTransactions: calls,
  };
  writeFileSync(`fixtures/hacks/${s.id}.json`, JSON.stringify(out, null, 2) + "\n");
  console.log(s.id, "block", out.tx.block, "safe txs:", calls.map((c) => `safe ${c.safe} -> ${c.to} op=${c.operation} data=${c.data.slice(0, 74)}…(${(c.data.length - 2) / 2} bytes)`).join(" | "));
}
