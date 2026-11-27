// Read-only JSON-RPC to public mainnet nodes, for the Hack Replay fixtures.
export const RPC: Record<string, string> = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  arbitrum: "https://arb1.arbitrum.io/rpc",
  bsc: "https://bsc-dataseed.bnbchain.org",
  // event search only: free plan allows 100-block ranges
  "ethereum-logs": "https://eth.drpc.org",
};
export async function rpc(chain: string, method: string, params: unknown[]): Promise<any> {
  const r = await fetch(RPC[chain], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j: any = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}
