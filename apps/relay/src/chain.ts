// The relay's own, server-side reads of QoreChain (to check signatures before storing them) and its
// broadcast. Server-side code is not limited by CORS. The apps do NOT go through here.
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
  /** Broadcast fully signed tx bytes (base64). Returns the node's JSON answer. */
  broadcast(txBase64: string): Promise<{ status: number; body: string }>;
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
    async broadcast(txBase64) {
      const r = await f(rest + "/cosmos/tx/v1beta1/txs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tx_bytes: txBase64, mode: "BROADCAST_MODE_SYNC" }),
      });
      return { status: r.status, body: await r.text() };
    },
  };
}
