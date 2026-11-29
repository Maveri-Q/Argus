// Attacker review fixture: a fake QoreChain node (honest answers, no network) and a fake relay (the attacker).
// Throwaway keys, made fresh each run. Nothing is broadcast.
import { Secp256k1 } from "@cosmjs/crypto";
import { pubkeyToAddress, encodeSecp256k1Pubkey, createMultisigThresholdPubkey } from "@cosmjs/amino";
import { BinaryWriter } from "cosmjs-types/binary";
import { QueryAccountResponse } from "cosmjs-types/cosmos/auth/v1beta1/query";
import { BaseAccount } from "cosmjs-types/cosmos/auth/v1beta1/auth";
import { LegacyAminoPubKey } from "cosmjs-types/cosmos/crypto/multisig/keys";
import { PubKey as Secp256k1PubKey } from "cosmjs-types/cosmos/crypto/secp256k1/keys";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { generatePqcKeypair } from "@qorechain/sdk";
import { fromBase64 } from "@cosmjs/encoding";
import { QueryMultisigResponse } from "../../src/proto/multisig.ts";
import { expectedScreens } from "../../src/textual.ts";
import { RelayClient, type MemberKeys, type RelayRecord } from "../../src/signer.ts";
import type { ChainSocket } from "../../src/chain.ts";

export const CHAIN_ID = "qorechain-diana";
export const ACCOUNT_NUMBER = 7n;
export const SEQUENCE = 3n;

export async function makeTreasury() {
  const members: MemberKeys[] = [];
  for (let i = 0; i < 3; i++) {
    const priv = new Uint8Array(32).map(() => Math.floor(Math.random() * 256));
    priv[0] = 1 + i;
    const kp = await Secp256k1.makeKeypair(priv);
    const pub = Secp256k1.compressPubkey(kp.pubkey);
    const pq = generatePqcKeypair();
    members.push({
      address: pubkeyToAddress(encodeSecp256k1Pubkey(pub), "qor"),
      classicalPublicKey: pub,
      classicalPrivateKey: priv,
      pqPublicKey: pq.publicKey,
      pqSecretKey: pq.secretKey,
    });
  }
  const multisig = createMultisigThresholdPubkey(members.map((m) => encodeSecp256k1Pubkey(m.classicalPublicKey)), 2, true);
  const treasury = pubkeyToAddress(multisig, "qor");
  return { members, multisig, treasury };
}

/** An honest node: answers the account, member set and textual queries the way QoreChain would. */
export function honestChain(t: { members: MemberKeys[]; treasury: string }, chainId = CHAIN_ID): ChainSocket {
  const query = async (path: string, data: Uint8Array): Promise<Uint8Array> => {
    if (path === "/cosmos.auth.v1beta1.Query/Account") {
      const lk = LegacyAminoPubKey.encode({
        threshold: 2,
        publicKeys: t.members.map((m) => ({ typeUrl: "/cosmos.crypto.secp256k1.PubKey", value: Secp256k1PubKey.encode({ key: m.classicalPublicKey }).finish() })),
      }).finish();
      const acc = BaseAccount.encode({ address: t.treasury, pubKey: { typeUrl: "/cosmos.crypto.multisig.LegacyAminoPubKey", value: lk }, accountNumber: ACCOUNT_NUMBER, sequence: SEQUENCE }).finish();
      return QueryAccountResponse.encode({ account: { typeUrl: "/cosmos.auth.v1beta1.BaseAccount", value: acc } }).finish();
    }
    if (path === "/qorechain.pqc.v1.MultisigQuery/Multisig") {
      return QueryMultisigResponse.encode(QueryMultisigResponse.fromPartial({
        found: true,
        multisig: { address: t.treasury, algorithmId: 1, algorithmName: "ML-DSA-87", threshold: 2, publicKeys: t.members.map((m) => m.pqPublicKey), version: "1", members: t.members.map((m) => m.address) },
      })).finish();
    }
    if (path === "/qorechain.pqc.v1.Textual/TextualSignDoc") {
      // Decode QueryTextualSignDocRequest{tx_bytes=1} -> TxRaw{body=1, auth=2}, render with the node's OWN chain id.
      const { BinaryReader } = await import("cosmjs-types/binary");
      const { TxRaw } = await import("cosmjs-types/cosmos/tx/v1beta1/tx");
      const r = new BinaryReader(data);
      let tx = new Uint8Array();
      while (r.pos < r.len) { const tag = r.uint32(); if (tag >>> 3 === 1) tx = r.bytes(); else r.skipType(tag & 7); }
      const raw = TxRaw.decode(tx);
      // expectedScreens rebuilds the stand-in auth info itself from the fee; pass the request's auth info through.
      const screens = expectedScreens(chainId, raw.bodyBytes, raw.authInfoBytes);
      const w = new BinaryWriter();
      for (const s of screens) {
        const inner = new BinaryWriter();
        if (s.title) inner.uint32(10).string(s.title);
        if (s.content) inner.uint32(18).string(s.content);
        if (s.indent) inner.uint32(24).uint32(s.indent);
        if (s.expert) inner.uint32(32).bool(true);
        w.uint32(18).bytes(inner.finish());
      }
      return w.finish();
    }
    throw new Error("fake chain: unexpected query " + path);
  };
  return { query } as unknown as ChainSocket;
}

/** The attacker's relay: serves whatever record we put in `records`, and logs every upload. */
export function evilRelay(records: Record<string, RelayRecord>) {
  const uploads: { path: string; body: any }[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method === "GET") {
      const id = path.split("/")[2];
      const rec = records[id];
      return new Response(JSON.stringify(rec ?? { error: "not found" }), { status: rec ? 200 : 404 });
    }
    uploads.push({ path, body });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  return { relay: new RelayClient("https://evil-relay.example", fetcher), uploads };
}

export const sendMsg = (from: string, to: string, amount: { denom: string; amount: string }[]) => ({
  typeUrl: "/cosmos.bank.v1beta1.MsgSend",
  value: MsgSend.encode({ fromAddress: from, toAddress: to, amount }).finish(),
});

export const b64 = fromBase64;
