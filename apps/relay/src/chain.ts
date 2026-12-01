// The relay's own, server-side reads of QoreChain (to check signatures before storing them) and its
// broadcast. Server-side code is not limited by CORS. The apps do NOT go through here.
import { fromBase64, toBase64 } from "@cosmjs/encoding";
import { createMultisigThresholdPubkey, type MultisigThresholdPubkey } from "@cosmjs/amino";
import { verifyRecipientCard } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/qoreseal/network";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import type { MemberOnChain } from "@argus/core";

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
  /** "" if the QoreSeal recipient card matches the account's ML-KEM and ML-DSA keys on chain, else why not. */
  checkCard(address: string, card: unknown): Promise<string>;
  /** A committed tx, or null. sender = the first message's sender. */
  txResult(hash: string): Promise<{ code: number; rawLog: string; sender: string; sequence?: string } | null>;
  /** For setups. A member's keys from the chain (problem says why they cannot be in a treasury yet). */
  member(address: string): Promise<MemberOnChain>;
  /** For setups. A new treasury's account (null if it has never received QOR) and whether it has a member set. */
  newTreasury(address: string): Promise<{ accountNumber: bigint; sequence: bigint; memberSetExists: boolean } | null>;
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
        memberClassicalKeys.map((k: Uint8Array) => ({ type: "tendermint/PubKeySecp256k1", value: toBase64(k) })),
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
    async checkCard(address, card) {
      const [kem, pq] = await Promise.all([fetchKemKey({ rest, address, fetch: f }), fetchPqKeyStatus({ rest, address, fetch: f })]);
      if (!kem.registered || !kem.publicKey) return "no ML-KEM-1024 key on chain for this address";
      if (!pq.registered || !pq.publicKey) return "no ML-DSA-87 key on chain for this address";
      try {
        verifyRecipientCard({ card: card as any, chainId: CHAIN_ID, address, pqPublicKey: pq.publicKey, mlkemPublicKey: kem.publicKey });
        return "";
      } catch (e: any) {
        return e.message;
      }
    },
    async txResult(hash) {
      const r = await f(`${rest}/cosmos/tx/v1beta1/txs/${hash}`);
      if (!r.ok) return null;
      const j: any = await r.json();
      const m = j.tx?.body?.messages?.[0] ?? {};
      return { code: Number(j.tx_response.code), rawLog: j.tx_response.raw_log ?? "", sender: m.from_address ?? m.sender ?? "", sequence: String(j.tx?.auth_info?.signer_infos?.[0]?.sequence ?? "") };
    },
    async member(address) {
      const none = (problem: string): MemberOnChain => ({ address, classical: null, pq: null, problem });
      const r = await f(`${rest}/cosmos/auth/v1beta1/accounts/${address}`);
      if (r.status === 404) return none("has no QOR yet, so it is not on chain. Open Argus Eye and join first.");
      if (!r.ok) throw new Error(`account ${address}: HTTP ${r.status}`);
      const a = ((await r.json()) as any).account;
      if (a?.["@type"] !== "/cosmos.auth.v1beta1.BaseAccount") return none("is not a personal account");
      if (!a.pub_key) return none("has not signed anything yet. Open Argus Eye and finish joining.");
      if (a.pub_key["@type"] !== "/cosmos.crypto.secp256k1.PubKey") return none("uses a key type Argus does not support (a treasury or an EVM key)");
      const classical = fromBase64(a.pub_key.key);
      const pq = await fetchPqKeyStatus({ rest, address, fetch: f });
      if (!pq.registered || !pq.publicKey) return { address, classical, pq: null, problem: "has no post-quantum key on chain yet. Open Argus Eye and finish joining." };
      return { address, classical, pq: pq.publicKey, problem: null };
    },
    async newTreasury(address) {
      const r = await f(`${rest}/cosmos/auth/v1beta1/accounts/${address}`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`account ${address}: HTTP ${r.status}`);
      const a = ((await r.json()) as any).account;
      const ms = await getJson(`/qorechain/pqc/v1/multisig/${address}`);
      return { accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence), memberSetExists: Boolean(ms.found) };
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
