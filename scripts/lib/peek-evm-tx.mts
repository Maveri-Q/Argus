import { rpc } from "./evm-fetch.ts";
const [chain, hash] = process.argv.slice(2);
const tx = await rpc(chain, "eth_getTransactionByHash", [hash]);
const rc = await rpc(chain, "eth_getTransactionReceipt", [hash]);
const blk = tx ? await rpc(chain, "eth_getBlockByNumber", [tx.blockNumber, false]) : null;
console.log(JSON.stringify({ from: tx?.from, to: tx?.to, block: tx && parseInt(tx.blockNumber, 16), time: blk && new Date(parseInt(blk.timestamp, 16) * 1000).toISOString(), status: rc?.status, selector: tx?.input.slice(0, 10), inputLen: tx?.input.length, input: tx?.input.slice(0, 1400) }, null, 1));
