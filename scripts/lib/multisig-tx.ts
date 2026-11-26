// Build, sign (PQ + classical), simulate and broadcast a transaction FROM the treasury multisig.
// Scripts only: in the real app each member signs on their own phone. Here one process holds
// all test keys so we can prove the bytes work end to end on testnet.
import { DirectSecp256k1Wallet } from "@cosmjs/proto-signing";
import { fromBech32, toBase64, fromBase64 } from "@cosmjs/encoding";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import type { Any } from "cosmjs-types/google/protobuf/any";
import { pqcSign, pqcVerify } from "@qorechain/sdk";
import {
  pqMultisigSigningPayload,
  buildMultisigExtension,
  multisigDirectAuthInfo,
  directSignDocBytes,
  assembleMultisigTx,
} from "../../packages/argus-core/src/multisig.ts";
import type { TreasuryKey } from "../../packages/argus-core/src/treasury.ts";
import { SignDoc } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { NET, type LoadedMember } from "./env.ts";

export const GAS_PRICE_UQOR = 0.15; // observed on diana (fee 38958 / gas 259720)

export async function accountInfo(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const r = await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!r.ok) throw new Error(`account ${address}: HTTP ${r.status}`);
  const j = (await r.json()) as any;
  return { accountNumber: BigInt(j.account.account_number), sequence: BigInt(j.account.sequence) };
}

export interface MultisigTxOptions {
  treasury: TreasuryKey;
  members: LoadedMember[];
  messages: Any[];
  memo?: string;
  gas: bigint;
  /** Member indices (treasury member order) that give ML-DSA-87 signatures. Omit for a classical-only tx. */
  pqSigners?: number[];
  /** Member indices that give the classical secp256k1 DIRECT signatures. */
  classicalSigners: number[];
}

export interface BuiltMultisigTx {
  txBytes: Uint8Array;
  signBytesSha256Hex?: string;
  fee: string;
}

export async function buildMultisigTx(o: MultisigTxOptions): Promise<BuiltMultisigTx> {
  const { accountNumber, sequence } = await accountInfo(o.treasury.address);
  const n = o.treasury.memberOrder.length;
  const bySlot = o.treasury.memberOrder.map((addr) => {
    const m = o.members.find((x) => x.classical.address === addr);
    if (!m) throw new Error(`no secret for member ${addr}`);
    return m;
  });

  const fee = {
    amount: [{ denom: NET.denom, amount: String(Math.ceil(Number(o.gas) * GAS_PRICE_UQOR)) }],
    gasLimit: o.gas,
    payer: "",
    granter: "",
  };
  const body: TxBody = {
    messages: o.messages,
    memo: o.memo ?? "",
    timeoutHeight: 0n,
    extensionOptions: [],
    nonCriticalExtensionOptions: [],
  };

  let signBytesSha256Hex: string | undefined;
  if (o.pqSigners && o.pqSigners.length > 0) {
    const address = fromBech32(o.treasury.address, 90).data;
    const { signBytes } = pqMultisigSigningPayload({ chainId: NET.chainId, accountNumber, sequence, address, body, fee });
    const { createHash } = await import("node:crypto");
    signBytesSha256Hex = createHash("sha256").update(signBytes).digest("hex");
    const sigs = new Map<number, Uint8Array>();
    for (const slot of o.pqSigners) {
      const m = bySlot[slot];
      const sig = pqcSign(m.pqc.secretKey, signBytes);
      if (!pqcVerify(m.pqc.publicKey, signBytes, sig)) throw new Error(`member ${slot}: own signature does not verify`);
      sigs.set(slot, sig);
    }
    body.extensionOptions = [buildMultisigExtension(n, sigs)];
  }

  const bodyBytes = TxBody.encode(body).finish();
  const authInfo = multisigDirectAuthInfo(o.treasury.pubkey, o.classicalSigners, sequence, fee);
  const authInfoBytes = AuthInfo.encode(authInfo).finish();
  const signDoc = SignDoc.decode(directSignDocBytes(bodyBytes, authInfoBytes, NET.chainId, accountNumber));

  const set = [...new Set(o.classicalSigners)].sort((a, b) => a - b);
  const classicalSigs: Uint8Array[] = [];
  for (const slot of set) {
    const m = bySlot[slot];
    const wallet = await DirectSecp256k1Wallet.fromKey(m.classical.privateKey, "qor");
    const { signature } = await wallet.signDirect(m.classical.address, signDoc);
    classicalSigs.push(fromBase64(signature.signature));
  }
  return {
    txBytes: assembleMultisigTx(bodyBytes, authInfoBytes, classicalSigs),
    signBytesSha256Hex,
    fee: `${fee.amount[0].amount} uqor`,
  };
}

export async function simulate(txBytes: Uint8Array): Promise<{ ok: boolean; gasUsed?: bigint; error?: string }> {
  const r = await fetch(`${NET.rest}/cosmos/tx/v1beta1/simulate`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: toBase64(txBytes) }),
  });
  const j = (await r.json()) as any;
  if (!r.ok) return { ok: false, error: j.message ?? JSON.stringify(j) };
  return { ok: true, gasUsed: BigInt(j.gas_info.gas_used) };
}

export async function broadcastAndWait(txBytes: Uint8Array): Promise<{ hash: string; code: number; height?: string; rawLog?: string }> {
  const r = await fetch(`${NET.rest}/cosmos/tx/v1beta1/txs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: toBase64(txBytes), mode: "BROADCAST_MODE_SYNC" }),
  });
  const j = (await r.json()) as any;
  const tr = j.tx_response;
  if (!tr) throw new Error(`broadcast failed: ${JSON.stringify(j)}`);
  if (tr.code !== 0) return { hash: tr.txhash, code: tr.code, rawLog: tr.raw_log };
  for (let i = 0; i < 30; i++) {
    await new Promise((res) => setTimeout(res, 2000));
    const q = await fetch(`${NET.rest}/cosmos/tx/v1beta1/txs/${tr.txhash}`);
    if (q.ok) {
      const t = ((await q.json()) as any).tx_response;
      return { hash: t.txhash, code: t.code, height: t.height, rawLog: t.raw_log };
    }
  }
  return { hash: tr.txhash, code: -1, rawLog: "not found after 60s" };
}

/** Simulate with a generous gas limit, then rebuild with the measured gas (+30%) and broadcast. */
export async function sendFromTreasury(o: Omit<MultisigTxOptions, "gas">) {
  const probe = await buildMultisigTx({ ...o, gas: 1_000_000n });
  const sim = await simulate(probe.txBytes);
  if (!sim.ok) return { simulated: false as const, error: sim.error };
  const gas = (sim.gasUsed! * 13n) / 10n + 10_000n;
  const final = await buildMultisigTx({ ...o, gas });
  const res = await broadcastAndWait(final.txBytes);
  return { simulated: true as const, gas, fee: final.fee, signBytesSha256Hex: final.signBytesSha256Hex, ...res };
}
