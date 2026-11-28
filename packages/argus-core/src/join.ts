// Join a treasury from a phone. Everything goes over the RPC WebSocket (the public REST API blocks browsers).
//
// A new member needs, on chain, on their OWN account:
//   1. some QOR for fees (someone sends it; a new account does not exist on chain until it receives funds),
//   2. their ML-DSA-87 key, with proof of possession (MsgRegisterPQCKeyV2, signed classical-only: it is the
//      transaction that creates the post-quantum layer),
//   3. their ML-KEM-1024 key, so sealed proposals can be encrypted to them (MsgRegisterKEMKey, signed with both keys),
// and, on the relay, 4. a recipient card signed with both keys (the relay and every sealer check it against 2 and 3).
// After that, the treasury's members add this address to the member set (a separate, 2-of-3 approved transaction).
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { encodePubkey, makeAuthInfoBytes } from "@cosmjs/proto-signing";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { QueryAccountRequest, QueryAccountResponse } from "cosmjs-types/cosmos/auth/v1beta1/query";
import { BaseAccount } from "cosmjs-types/cosmos/auth/v1beta1/auth";
import { BinaryReader, BinaryWriter } from "cosmjs-types/binary";
import { toHex } from "@cosmjs/encoding";
import { buildRegisterPqKeyMessage, signHybrid, type SignBytesVersion } from "@qorechain/qoresign";
import { buildRegisterKemKeyMessage, signRecipientCard, verifyRecipientCard } from "@qorechain/qoreseal";
import { ChainSocket, fetchBalances, simulateTx, broadcastTx, txByHash } from "./chain.ts";
import { fetchKemKey } from "./seal.ts";
import type { MemberKeys, RelayClient } from "./signer.ts";

export const DENOM = "uqor";
const GAS_PRICE = 0.15; // uqor per gas, as the scripts use

/** The account's number and sequence, or null if it does not exist on chain yet (never received funds). */
export async function fetchBaseAccount(c: ChainSocket, address: string): Promise<{ accountNumber: bigint; sequence: bigint } | null> {
  const r = await c.abciQuery("/cosmos.auth.v1beta1.Query/Account", QueryAccountRequest.encode({ address }).finish());
  if (r.code !== 0) {
    if (/not found/i.test(r.log)) return null;
    throw new Error(`account query: code ${r.code} ${r.log}`);
  }
  const any = QueryAccountResponse.decode(r.value).account;
  if (!any || any.typeUrl !== "/cosmos.auth.v1beta1.BaseAccount") throw new Error(`unexpected account type ${any?.typeUrl}`);
  const acc = BaseAccount.decode(any.value);
  if (acc.address !== address) throw new Error("the chain answered for a different address");
  return { accountNumber: acc.accountNumber, sequence: acc.sequence };
}

/** Every bytes field in a protobuf message, at any depth (best effort: a field that parses as a message is also searched). */
function bytesFields(b: Uint8Array, depth = 0, out: Uint8Array[] = []): Uint8Array[] {
  if (depth > 4) return out;
  try {
    const r = new BinaryReader(b);
    while (r.pos < r.len) {
      const tag = r.uint32();
      if ((tag & 7) === 2) {
        const v = r.bytes();
        out.push(v);
        bytesFields(v, depth + 1, out);
      } else r.skipType(tag & 7);
    }
  } catch { /* not a message */ }
  return out;
}

/** The ML-DSA-87 public key the chain holds for this account, or null if none is registered. */
export async function fetchPqKey(c: ChainSocket, address: string): Promise<Uint8Array | null> {
  const r = await c.abciQuery("/qorechain.pqc.v1.Query/Account", new BinaryWriter().uint32(10).string(address).finish());
  if (r.code !== 0) {
    if (/not found|not registered/i.test(r.log)) return null;
    throw new Error(`PQC key query: code ${r.code} ${r.log}`);
  }
  return bytesFields(r.value).find((x) => x.length === 2592) ?? null;
}

export interface JoinStatus {
  address: string;
  exists: boolean;
  uqor: bigint;
  pqKey: "missing" | "matches" | "different";
  kemKey: "missing" | "matches" | "different";
  card: "missing" | "matches" | "different";
}

export async function joinStatus(c: ChainSocket, relay: RelayClient, me: MemberKeys): Promise<JoinStatus> {
  if (!me.sealKeys) throw new Error("This phone has no encryption key. Set it up again from the recovery phrase.");
  const [acc, bal, pq, kem, card] = await Promise.all([
    fetchBaseAccount(c, me.address),
    fetchBalances(c, me.address).catch(() => []),
    fetchPqKey(c, me.address),
    fetchKemKey(c, me.address),
    relay.card(me.address).then((x) => x.card).catch(() => null),
  ]);
  const same = (a: Uint8Array | null | undefined, b: Uint8Array) => (!a ? "missing" : toHex(a) === toHex(b) ? "matches" : "different") as "missing" | "matches" | "different";
  let cardState: JoinStatus["card"] = "missing";
  if (card) {
    try {
      verifyRecipientCard({ card, chainId: "qorechain-diana", address: me.address, pqPublicKey: me.pqPublicKey, mlkemPublicKey: me.sealKeys.mlkemPublicKey });
      cardState = "matches";
    } catch {
      cardState = "different";
    }
  }
  return {
    address: me.address,
    exists: !!acc,
    uqor: BigInt(bal.find((b) => b.denom === DENOM)?.amount ?? "0"),
    pqKey: same(pq, me.pqPublicKey),
    kemKey: same(kem?.publicKey, me.sealKeys.mlkemPublicKey),
    card: cardState,
  };
}

const classicalKey = (me: MemberKeys) => ({ type: "secp256k1" as const, privateKey: me.classicalPrivateKey, publicKey: me.classicalPublicKey });

/** Sign, simulate for gas, broadcast (retrying once with the other sign-bytes version), wait for the block. */
export async function sendOwnTx(c: ChainSocket, chainId: string, me: MemberKeys, msgs: { typeUrl: string; value: Uint8Array } | { typeUrl: string; value: Uint8Array }[], memo: string, mode: "classicalOnly" | "hybrid"): Promise<string> {
  const acc = await fetchBaseAccount(c, me.address);
  if (!acc) throw new Error("This address has no QOR yet, so it does not exist on chain. Ask a member to send it 1 QOR first.");
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: Array.isArray(msgs) ? msgs : [msgs], memo })).finish();
  const sign = (gas: number, version: SignBytesVersion) =>
    signHybrid({
      chainId, accountNumber: acc.accountNumber, bodyBytes,
      authInfoBytes: makeAuthInfoBytes(
        [{ pubkey: encodePubkey(encodeSecp256k1Pubkey(me.classicalPublicKey)), sequence: acc.sequence }],
        [{ denom: DENOM, amount: String(Math.ceil(gas * GAS_PRICE)) }], gas, undefined, undefined, 1,
      ),
      classicalKey: classicalKey(me),
      pqKey: mode === "hybrid" ? { publicKey: me.pqPublicKey, secretKey: me.pqSecretKey } : undefined,
      mode, signBytesVersion: version,
    }).txBytes;
  let gas = 600_000;
  try {
    const sim = await simulateTx(c, sign(gas, "v2"));
    if (sim.gasUsed > 0n) gas = Math.ceil(Number(sim.gasUsed) * 1.4);
  } catch { /* keep the default; the broadcast reports any real problem */ }
  let res = await broadcastTx(c, sign(gas, "v2"));
  if (res.code !== 0 && /sign.?bytes|signature verification/i.test(res.log)) res = await broadcastTx(c, sign(gas, "v1"));
  if (res.code !== 0) throw new Error(plainRefusal(res.code, res.log));
  for (let i = 0; i < 40; i++) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const t = await txByHash(c, res.hash);
    if (t) {
      if (t.code !== 0) throw new Error(`The chain refused it in the block: ${plainRefusal(t.code, t.log)}`);
      return res.hash;
    }
  }
  throw new Error(`Sent (${res.hash}), but it is not in a block after 60 seconds. Check it on the explorer, then try again.`);
}

function plainRefusal(code: number, log: string): string {
  if (/insufficient funds|insufficient fee/i.test(log)) return "Not enough QOR for the fee. Ask a member to send this address 1 QOR.";
  if (/already registered|already exists/i.test(log)) return "This key is already registered on chain.";
  return `code ${code}: ${log || "no reason given"}`;
}

/** Step 2: register this phone's ML-DSA-87 key, with proof of possession. */
export function registerPqKey(c: ChainSocket, chainId: string, me: MemberKeys): Promise<string> {
  const msg = buildRegisterPqKeyMessage({ chainId, account: me.address, pqKey: { publicKey: me.pqPublicKey, secretKey: me.pqSecretKey }, classicalPublicKey: me.classicalPublicKey });
  return sendOwnTx(c, chainId, me, msg, "argus: register ML-DSA-87 key", "classicalOnly");
}

/** Step 3: register this phone's ML-KEM-1024 key, so sealed proposals can be encrypted to it. */
export function registerKemKey(c: ChainSocket, chainId: string, me: MemberKeys): Promise<string> {
  if (!me.sealKeys) throw new Error("This phone has no encryption key.");
  const msg = buildRegisterKemKeyMessage({ sender: me.address, mlkemPublicKey: me.sealKeys.mlkemPublicKey });
  return sendOwnTx(c, chainId, me, msg, "argus: register ML-KEM-1024 key for sealed proposals", "hybrid");
}

/** Step 4: sign and publish this phone's recipient card. The relay checks it against the chain. */
export async function publishCard(relay: RelayClient, chainId: string, me: MemberKeys): Promise<void> {
  if (!me.sealKeys) throw new Error("This phone has no encryption key.");
  const card = signRecipientCard({ chainId, address: me.address, keys: me.sealKeys, classicalKey: classicalKey(me), pqKey: { secretKey: me.pqSecretKey } });
  await relay.putCard(me.address, card);
}
