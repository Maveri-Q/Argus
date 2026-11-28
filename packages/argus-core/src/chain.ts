// Talk to QoreChain straight from a browser, with no Argus server in between.
//
// Tested 27 Nov 2026: the public REST (api-testnet) and CometBFT RPC HTTP (rpc-testnet) sent no CORS
// headers, so browsers blocked them. Since 28 Nov the QoreChain team allows them (CORS on, after our request);
// the apps keep using the WebSocket. The CometBFT RPC WebSocket (wss://rpc-testnet.qore.host/websocket)
// accepts other origins, and abci_query over it reaches the chain's gRPC queries: accounts, the PQ member
// set, tx decode, simulate, and the textual sign doc. So the phone asks the chain itself.
// Works in browsers and in Node 22+ (global WebSocket).
import { toHex, fromBase64, toBase64, fromBech32 } from "@cosmjs/encoding";
import { pubkeyToAddress, type MultisigThresholdPubkey } from "@cosmjs/amino";
import { BinaryWriter } from "cosmjs-types/binary";
import { QueryAccountRequest, QueryAccountResponse } from "cosmjs-types/cosmos/auth/v1beta1/query";
import { BaseAccount } from "cosmjs-types/cosmos/auth/v1beta1/auth";
import { LegacyAminoPubKey } from "cosmjs-types/cosmos/crypto/multisig/keys";
import { PubKey as Secp256k1PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { SimulateRequest, SimulateResponse } from "cosmjs-types/cosmos/tx/v1beta1/service";
import { QueryAllBalancesRequest, QueryAllBalancesResponse } from "cosmjs-types/cosmos/bank/v1beta1/query";
import { QueryMultisigRequest, QueryMultisigResponse } from "./proto/multisig.ts";

export const DEFAULT_RPC_WS = "wss://rpc-testnet.qore.host/websocket";

export interface AbciResult {
  code: number;
  log: string;
  value: Uint8Array;
  height: string;
}

export const DEFAULT_RPC_HTTP = "https://rpc-testnet.qore.host";

export class ChainSocket {
  private ws!: WebSocket;
  private next = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: any }>();
  private opened: Promise<void>;
  /** http(s):// URL = plain JSON-RPC over HTTP POST. For servers (the Judge Mode bots): no CORS there. */
  private readonly http: boolean;

  constructor(readonly url: string = DEFAULT_RPC_WS, private timeoutMs = 15000) {
    this.http = /^https?:\/\//.test(url);
    if (this.http) {
      this.opened = Promise.resolve();
      return;
    }
    this.opened = new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error(`cannot connect to ${url}`));
      this.ws.onclose = () => {
        for (const p of this.pending.values()) p.reject(new Error("connection closed"));
        this.pending.clear();
      };
      this.ws.onmessage = (m) => {
        let j: any;
        try {
          j = JSON.parse(typeof m.data === "string" ? m.data : String(m.data));
        } catch {
          return;
        }
        const p = this.pending.get(j.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(j.id);
        if (j.error) p.reject(new Error(`${j.error.message}: ${j.error.data ?? ""}`));
        else p.resolve(j.result);
      };
    });
    // A socket closed before it was used must not raise an unhandled error; calls still see the failure.
    this.opened.catch(() => {});
  }

  async call(method: string, params: Record<string, unknown>): Promise<any> {
    await this.opened;
    const id = this.next++;
    if (this.http) {
      const r = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: AbortSignal.timeout(this.timeoutMs),
      }).catch((e) => { throw new Error(`${method}: cannot reach ${this.url} (${e.message})`); });
      const j: any = await r.json().catch(() => ({}));
      if (j.error) throw new Error(`${j.error.message}: ${j.error.data ?? ""}`);
      if (!r.ok || !("result" in j)) throw new Error(`${method}: HTTP ${r.status}`);
      return j.result;
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method}: no answer in ${this.timeoutMs} ms`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  /** gRPC query through ABCI. data is the protobuf request; over JSON-RPC it travels as hex. */
  async abciQuery(path: string, data: Uint8Array): Promise<AbciResult> {
    const r = await this.call("abci_query", { path, data: toHex(data), height: "0", prove: false });
    const res = r.response;
    return { code: res.code ?? 0, log: res.log ?? "", value: res.value ? fromBase64(res.value) : new Uint8Array(), height: res.height };
  }

  async query(path: string, data: Uint8Array): Promise<Uint8Array> {
    const r = await this.abciQuery(path, data);
    if (r.code !== 0) throw new Error(`${path}: code ${r.code} ${r.log}`);
    return r.value;
  }

  close() {
    if (this.http) return;
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

export interface ChainAccount {
  accountNumber: bigint;
  sequence: bigint;
  /** The multisig key, if the account has one on chain (it does after its first transaction). */
  multisig: MultisigThresholdPubkey | null;
  memberClassicalKeys: Uint8Array[];
}

export async function fetchAccount(c: ChainSocket, address: string): Promise<ChainAccount> {
  const v = await c.query("/cosmos.auth.v1beta1.Query/Account", QueryAccountRequest.encode({ address }).finish());
  const any = QueryAccountResponse.decode(v).account;
  if (!any || any.typeUrl !== "/cosmos.auth.v1beta1.BaseAccount") throw new Error(`unexpected account type ${any?.typeUrl}`);
  const acc = BaseAccount.decode(any.value);
  if (acc.address !== address) throw new Error("the chain answered for a different address");
  let multisig: MultisigThresholdPubkey | null = null;
  let memberClassicalKeys: Uint8Array[] = [];
  if (acc.pubKey?.typeUrl === "/cosmos.crypto.multisig.LegacyAminoPubKey") {
    const lk = LegacyAminoPubKey.decode(acc.pubKey.value);
    memberClassicalKeys = lk.publicKeys.map((k) => {
      if (k.typeUrl !== "/cosmos.crypto.secp256k1.PubKey") throw new Error(`unsupported member key ${k.typeUrl}`);
      return Secp256k1PubKey.decode(k.value).key;
    });
    multisig = {
      type: "tendermint/PubKeyMultisigThreshold",
      value: {
        threshold: String(lk.threshold),
        pubkeys: memberClassicalKeys.map((k) => ({ type: "tendermint/PubKeySecp256k1", value: toBase64(k) })),
      },
    };
    if (pubkeyToAddress(multisig, "qor") !== address) throw new Error("the multisig key does not hash to this address");
  }
  return { accountNumber: acc.accountNumber, sequence: acc.sequence, multisig, memberClassicalKeys };
}

export interface ChainMemberSet {
  threshold: number;
  algorithmId: number;
  publicKeys: Uint8Array[]; // ML-DSA-87, member order
  members: string[];
  version: string;
}

export async function fetchMemberSet(c: ChainSocket, address: string): Promise<ChainMemberSet | null> {
  const v = await c.query("/qorechain.pqc.v1.MultisigQuery/Multisig", QueryMultisigRequest.encode({ address }).finish());
  const r = QueryMultisigResponse.decode(v);
  if (!r.found || !r.multisig) return null;
  if (r.multisig.address !== address) throw new Error("the chain answered for a different address");
  return {
    threshold: r.multisig.threshold,
    algorithmId: r.multisig.algorithmId,
    publicKeys: r.multisig.publicKeys,
    members: r.multisig.members,
    version: r.multisig.version,
  };
}

export async function fetchBalances(c: ChainSocket, address: string): Promise<{ denom: string; amount: string }[]> {
  const v = await c.query("/cosmos.bank.v1beta1.Query/AllBalances", QueryAllBalancesRequest.encode({ address, resolveDenom: false }).finish());
  return QueryAllBalancesResponse.decode(v).balances.map((b) => ({ denom: b.denom, amount: b.amount }));
}

export async function simulateTx(c: ChainSocket, txBytes: Uint8Array): Promise<{ gasUsed: bigint }> {
  const v = await c.query("/cosmos.tx.v1beta1.Service/Simulate", SimulateRequest.encode({ txBytes }).finish());
  return { gasUsed: SimulateResponse.decode(v).gasInfo?.gasUsed ?? 0n };
}

/** broadcast_tx_sync: CheckTx result only. Poll txByHash for the block result. */
export async function broadcastTx(c: ChainSocket, txBytes: Uint8Array): Promise<{ hash: string; code: number; log: string }> {
  const r = await c.call("broadcast_tx_sync", { tx: toBase64(txBytes) });
  return { hash: String(r.hash).toUpperCase(), code: Number(r.code ?? 0), log: r.log ?? "" };
}

export async function txByHash(c: ChainSocket, hashHex: string): Promise<{ height: string; code: number; log: string } | null> {
  try {
    const bytes = hashHex.match(/../g)!.map((h) => parseInt(h, 16));
    const r = await c.call("tx", { hash: toBase64(new Uint8Array(bytes)), prove: false });
    return { height: r.height, code: Number(r.tx_result?.code ?? 0), log: r.tx_result?.log ?? "" };
  } catch {
    return null;
  }
}

/** Raw protobuf: field 1 = bytes (used for a few request messages we build by hand). */
export function bytesField1(b: Uint8Array): Uint8Array {
  return new BinaryWriter().uint32(10).bytes(b).finish();
}

export const addressBytes = (a: string) => fromBech32(a, 90).data;
