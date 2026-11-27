// The relay's only way to reach QoreChain: a fixed public node and a short list of paths.
// Browsers cannot call the node themselves (it sends no CORS headers), so the apps go through here.
import { fromBase64 } from "@cosmjs/encoding";
import { createMultisigThresholdPubkey, type MultisigThresholdPubkey } from "@cosmjs/amino";

export const NODE_REST = "https://api-testnet.qore.host";
export const CHAIN_ID = "qorechain-diana";

export interface TreasuryOnChain {
  address: string;
  accountNumber: bigint;
  sequence: bigint;
  pubkey: MultisigThresholdPubkey;
  memberClassicalKeys: Uint8Array[]; // compressed secp256k1, in member order
  memberPqKeys: Uint8Array[]; // ML-DSA-87, in member order (the registered PQ member set)
  threshold: number;
}

export interface Chain {
  treasury(address: string): Promise<TreasuryOnChain>;
  /** Raw pass-through for the apps (GET or POST JSON). Only allow-listed paths. */
  proxy(method: "GET" | "POST", path: string, body?: string): Promise<{ status: number; body: string }>;
}

const GET_PATHS = [
  /^\/cosmos\/auth\/v1beta1\/accounts\/qor1[0-9a-z]{38,58}$/,
  /^\/cosmos\/bank\/v1beta1\/balances\/qor1[0-9a-z]{38,58}$/,
  /^\/qorechain\/pqc\/v1\/multisig\/qor1[0-9a-z]{38,58}$/,
  /^\/qorechain\/pqc\/v1\/(account|key|status)\/qor1[0-9a-z]{38,58}$/,
  /^\/cosmos\/tx\/v1beta1\/txs\/[0-9A-F]{64}$/,
];
const POST_PATHS = ["/cosmos/tx/v1beta1/decode", "/cosmos/tx/v1beta1/simulate", "/cosmos/tx/v1beta1/txs"];

export function isAllowed(method: string, path: string): boolean {
  return method === "GET" ? GET_PATHS.some((r) => r.test(path)) : method === "POST" && POST_PATHS.includes(path);
}

export function liveChain(rest = NODE_REST, f: typeof fetch = fetch): Chain {
  const getJson = async (path: string) => {
    const r = await f(rest + path);
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return (await r.json()) as any;
  };
  return {
    async treasury(address) {
      const [acc, ms] = await Promise.all([getJson(`/cosmos/auth/v1beta1/accounts/${address}`), getJson(`/qorechain/pqc/v1/multisig/${address}`)]);
      const a = acc.account;
      const pk = a.pub_key;
      if (!pk || pk["@type"] !== "/cosmos.crypto.multisig.LegacyAminoPubKey")
        throw new Error("this account has no multisig public key on chain yet");
      const memberClassicalKeys = pk.public_keys.map((k: any) => fromBase64(k.key));
      const pubkey = createMultisigThresholdPubkey(
        memberClassicalKeys.map((k: Uint8Array) => ({ type: "tendermint/PubKeySecp256k1", value: Buffer.from(k).toString("base64") })),
        Number(pk.threshold),
        true, // keep the chain's member order
      );
      if (!ms.found) throw new Error("this treasury has no post-quantum member set registered");
      return {
        address,
        accountNumber: BigInt(a.account_number),
        sequence: BigInt(a.sequence),
        pubkey,
        memberClassicalKeys,
        memberPqKeys: ms.multisig.public_keys.map((k: string) => fromBase64(k)),
        threshold: Number(ms.multisig.threshold),
      };
    },
    async proxy(method, path, body) {
      if (!isAllowed(method, path)) return { status: 403, body: JSON.stringify({ error: "path not allowed" }) };
      const r = await f(rest + path, method === "POST" ? { method, headers: { "content-type": "application/json" }, body } : undefined);
      return { status: r.status, body: await r.text() };
    },
  };
}
