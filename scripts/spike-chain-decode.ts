// Spike (read-only, nothing is broadcast): can a QoreChain node decode a treasury tx for us,
// so a signer's phone has a second, independent decoder to compare with its own?
//   A. textual_sign_doc with the real multisig signer info
//   B. textual_sign_doc with a synthetic single-signer auth info (same body)
//   C. /cosmos/tx/v1beta1/decode (the node's own protobuf decoder -> JSON)
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { encodePubkey } from "@cosmjs/proto-signing";
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { toBase64 } from "@cosmjs/encoding";
import { Any } from "cosmjs-types/google/protobuf/any";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { multisigDirectAuthInfo } from "../packages/argus-core/src/multisig.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { accountInfo } from "./lib/multisig-tx.ts";

const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const alice = members.find((m) => m.name === "alice")!;
const { accountNumber, sequence } = await accountInfo(treasury.address);

const body: TxBody = {
  messages: [
    {
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: MsgSend.encode({
        fromAddress: treasury.address,
        toAddress: alice.classical.address,
        amount: [{ denom: NET.denom, amount: "1234567" }],
      }).finish(),
    },
  ],
  memo: "argus spike",
  timeoutHeight: 0n,
  extensionOptions: [],
  nonCriticalExtensionOptions: [],
};
const bodyBytes = TxBody.encode(body).finish();
const fee = { amount: [{ denom: NET.denom, amount: "50000" }], gasLimit: 300000n, payer: "", granter: "" };

async function post(path: string, payload: unknown) {
  const r = await fetch(NET.rest + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await r.text();
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    j = { raw: text.slice(0, 300) };
  }
  return { status: r.status, j };
}
const anyJson = (a: Any) => ({ "@type": a.typeUrl, key: toBase64(a.value.slice(2)) });

// A. multisig signer info
{
  const ai = AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, [0, 1], sequence, fee)).finish();
  const tx = TxRaw.encode({ bodyBytes, authInfoBytes: ai, signatures: [] }).finish();
  const r = await post("/qorechain/pqc/v1/textual_sign_doc", {
    tx_bytes: toBase64(tx),
    signer_address: treasury.address,
    account_number: accountNumber.toString(),
    sequence: sequence.toString(),
  });
  console.log(`A. textual (multisig signer): HTTP ${r.status}`, r.j.message ?? `${r.j.screens?.length} screens`);
}

// B. synthetic single signer (alice's key), mode TEXTUAL, same body
{
  const pk = encodePubkey(encodeSecp256k1Pubkey(alice.classical.publicKey));
  const ai = AuthInfo.encode({
    signerInfos: [{ publicKey: pk, modeInfo: { single: { mode: SignMode.SIGN_MODE_TEXTUAL } }, sequence: 0n }],
    fee,
  }).finish();
  const tx = TxRaw.encode({ bodyBytes, authInfoBytes: ai, signatures: [] }).finish();
  const r = await post("/qorechain/pqc/v1/textual_sign_doc", {
    tx_bytes: toBase64(tx),
    public_key: anyJson(pk),
    account_number: "0",
    sequence: "0",
  });
  console.log(`B. textual (synthetic signer): HTTP ${r.status}`, r.j.message ?? "");
  for (const s of r.j.screens ?? []) {
    if (s.expert) continue;
    console.log(`   ${"  ".repeat(s.indent ?? 0)}${s.title ? s.title + ": " : ""}${s.content}`);
  }
}

// C. the node's protobuf decoder
{
  const ai = AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, [0, 1], sequence, fee)).finish();
  const tx = TxRaw.encode({ bodyBytes, authInfoBytes: ai, signatures: [] }).finish();
  const r = await post("/cosmos/tx/v1beta1/decode", { tx_bytes: toBase64(tx) });
  console.log(`C. decode: HTTP ${r.status}`, r.j.message ?? JSON.stringify(r.j.tx?.body?.messages));
}
