// Step 15 (TESTNET): every member puts an ML-KEM-1024 encryption key on chain (MsgRegisterKEMKey, from their own
// account, signed with both keys) and signs a QoreSeal recipient card. Cards are public: saved in cards/ and
// posted to the relay. Based on build-before-qday/workshop-3/01-qoreseal. Skips members already done.
// Usage: tsx scripts/15-register-kem-keys.ts [relayUrl]
import { writeFileSync } from "node:fs";
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { encodePubkey, makeAuthInfoBytes } from "@cosmjs/proto-signing";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { toHex } from "@cosmjs/encoding";
import { addressFromPublicKey, deriveCanonicalPqKey, deriveClassicalKey, signHybrid } from "@qorechain/qoresign";
import { simulateTx, submitWithSignBytesFallback } from "@qorechain/qoresign/network";
import { buildRegisterKemKeyMessage, deriveSealKeys, describeKemRegistryError, signRecipientCard, verifyRecipientCard } from "@qorechain/qoreseal";
import { ChainSocket, fetchKemKey, fetchMemberSet } from "../packages/argus-core/src/index.ts";
import { NET, loadMembersFile } from "./lib/env.ts";

const relay = process.argv[2] ?? "https://argus-relay.argus-qday.workers.dev";
const TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const getJson = async (p: string) => { const r = await fetch(NET.rest + p); return r.ok ? ((await r.json()) as any) : null; };

const chain = new ChainSocket();
const ms = (await fetchMemberSet(chain, TREASURY))!;
const file = loadMembersFile();
for (const secret of file.members) {
  const classical = deriveClassicalKey({ mnemonic: secret.mnemonic });
  const address = addressFromPublicKey(classical.publicKey, "secp256k1").bech32;
  const pq = deriveCanonicalPqKey({ mnemonic: secret.mnemonic, address });
  const slot = ms.members.indexOf(address);
  if (slot < 0) throw new Error(`${secret.name}: ${address} is not in the treasury's member set`);
  if (toHex(pq.publicKey) !== toHex(ms.publicKeys[slot])) throw new Error(`${secret.name}: QoreSign's ML-DSA-87 key differs from the one on chain`);
  const keys = deriveSealKeys({ mnemonic: secret.mnemonic, index: 0 });

  const onChain = await fetchKemKey(chain, address);
  if (onChain && toHex(onChain.publicKey) === toHex(keys.mlkemPublicKey)) {
    console.log(`${secret.name.padEnd(6)} ML-KEM-1024 key already on chain (block ${onChain.registeredHeight})`);
  } else {
    const info = (await getJson(`/cosmos/auth/v1beta1/account_info/${address}`))?.info;
    const msg = buildRegisterKemKeyMessage({ sender: address, mlkemPublicKey: keys.mlkemPublicKey });
    const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages: [msg], memo: "argus: register ML-KEM-1024 key for sealed proposals" })).finish();
    const sign = (gas: bigint) =>
      signHybrid({
        chainId: NET.chainId, accountNumber: BigInt(info.account_number), bodyBytes,
        authInfoBytes: makeAuthInfoBytes(
          [{ pubkey: encodePubkey(encodeSecp256k1Pubkey(classical.publicKey)), sequence: BigInt(info.sequence ?? "0") }],
          [{ denom: NET.denom, amount: String(Math.ceil(Number(gas) * 0.15)) }], Number(gas), undefined, undefined, 1,
        ),
        classicalKey: classical, pqKey: pq, mode: "hybrid",
      }).txBytes;
    const sim = await simulateTx({ rest: NET.rest, txBytes: sign(600_000n) });
    const res = await submitWithSignBytesFallback({ rest: NET.rest, chainId: NET.chainId, sign: () => sign(sim.suggestedGasLimit) });
    if (res.code !== 0) throw new Error(`${secret.name}: refused: ${describeKemRegistryError(res.codespace, res.code) ?? res.log}`);
    let height = "";
    for (let i = 0; i < 40 && !height; i++) {
      await new Promise((ok) => setTimeout(ok, 1500));
      const tx = await getJson(`/cosmos/tx/v1beta1/txs/${res.txhash}`);
      if (tx) { if (tx.tx_response.code !== 0) throw new Error(`${secret.name}: failed in block: ${tx.tx_response.raw_log}`); height = tx.tx_response.height; }
    }
    console.log(`${secret.name.padEnd(6)} ML-KEM-1024 key registered: tx ${res.txhash} block ${height}`);
  }

  const kem = (await fetchKemKey(chain, address))!;
  const card = signRecipientCard({ chainId: NET.chainId, address, keys, classicalKey: classical, pqKey: pq });
  verifyRecipientCard({ card, chainId: NET.chainId, address, pqPublicKey: ms.publicKeys[slot], mlkemPublicKey: kem.publicKey });
  writeFileSync(`cards/${address}.json`, JSON.stringify(card, null, 2) + "\n");
  const r = await fetch(`${relay}/cards/${address}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ card }) });
  console.log(`${secret.name.padEnd(6)} card checked against the chain, saved in cards/, relay: HTTP ${r.status}`);
}
chain.close();
