// Step 4 (TESTNET): every member registers their own ML-DSA-87 key on their own account,
// with proof of possession. Skips members already registered.
import { TxClient, directSignerFromPrivateKey, ensurePqcRegistered } from "@qorechain/sdk";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";

const file = loadMembersFile();
for (const secret of file.members) {
  const m = await loadMember(secret);
  const signer = await directSignerFromPrivateKey(m.classical.privateKey, "qor");
  const client = await TxClient.connect({ rpcEndpoint: NET.rpc, signer, rest: NET.rest });
  try {
    const r = await ensurePqcRegistered(client, {
      pqcKeypair: m.pqc,
      ecdsaPubkey: m.classical.publicKey,
      rest: NET.rest,
      chainId: NET.chainId,
    });
    if (r.alreadyRegistered) {
      console.log(`${m.name.padEnd(6)} already registered (key matches: ${r.keyVerified})`);
    } else {
      console.log(`${m.name.padEnd(6)} registered: tx ${r.txHash} (code ${r.result?.code})`);
      if (r.result?.code !== 0) throw new Error(`${m.name}: ${r.result?.rawLog}`);
    }
  } finally {
    client.disconnect();
  }
}
