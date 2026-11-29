// Shared helpers for the "bytes" review tests. Added by the bytes reviewer; nothing here touches the network.
import { Secp256k1, Random } from "@cosmjs/crypto";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { makeTreasuryKey, buildProposal, type Proposal } from "../../src/index.ts";

export async function members(n = 3) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const priv = Random.getBytes(32);
    const kp = await Secp256k1.makeKeypair(priv);
    out.push({ priv, pub: Secp256k1.compressPubkey(kp.pubkey) });
  }
  return out;
}

export async function fixture(opts: { amount?: { denom: string; amount: string }[]; gas?: bigint; chainId?: string } = {}) {
  const ms = await members(3);
  const tk = makeTreasuryKey(ms.map((m) => m.pub), 2);
  const bob = makeTreasuryKey((await members(3)).map((m) => m.pub), 2).address;
  const msg = {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: MsgSend.encode({ fromAddress: tk.address, toAddress: bob, amount: opts.amount ?? [{ denom: "uqor", amount: "1000000" }] }).finish(),
  };
  const p: Proposal = buildProposal({
    chainId: opts.chainId ?? "qorechain-diana",
    treasury: tk.address,
    multisig: tk.pubkey,
    accountNumber: 7n,
    sequence: 3n,
    messages: [msg],
    memo: "",
    gas: opts.gas ?? 200000n,
    classicalSigners: [0, 1],
  });
  return { ms, tk, bob, p };
}
