// Step 7 (TESTNET): deploy ArgusVault with the treasury multisig as its owner from block one.
//
// EVM transactions on QoreChain need a registered ML-DSA-87 key AND a live EVM window (opened by a
// hybrid-signed native message). So a separate "deployer" (eth_secp256k1 unified account) does it:
//   1. alice funds the deployer (hybrid send)       2. deployer registers its PQC key
//   3. deployer opens a small EVM window (hybrid)   4. deployer deploys ArgusVault(owner = treasury)
// The deployer has NO power over the vault afterwards. Safe to re-run: each step is skipped when done.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import {
  TxClient,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  deriveUnifiedAccount,
  directSignerFromPrivateKey,
  fetchPqcStatus,
  generateMnemonic,
  openEvmWindowMsg,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { evmWindowCost, evmWindowStatus, qorechainTestnet } from "@qorechain/evm";
import { createPublicClient, createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { makeTreasuryKey } from "../packages/argus-core/src/treasury.ts";
import { NET, SECRETS_DIR, loadMembersFile, loadMember } from "./lib/env.ts";
import { accountInfo } from "./lib/multisig-tx.ts";

const DEPLOYER_FILE = join(SECRETS_DIR, "deployer.json");
const DEPLOYMENTS_FILE = join(process.cwd(), "docs", "deployments.json");
const FUND_UQOR = 8_000_000n;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function uqor(addr: string): Promise<bigint> {
  const r = await fetch(`${NET.rest}/cosmos/bank/v1beta1/balances/${addr}/by_denom?denom=${NET.denom}`);
  return BigInt(((await r.json()) as any).balance?.amount ?? "0");
}

async function ethNativeBroadcast(acc: UnifiedAccount, mode: "hybrid" | "classical", messages: any[]) {
  const { accountNumber, sequence } = await accountInfo(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: NET.chainId,
      accountNumber,
      sequence,
      fee: { amount: [{ denom: NET.denom, amount: "150000" }], gas: "900000" },
      messages,
    });
    if (res.code !== 0) throw new Error(`code ${res.code}: ${res.rawLog}`);
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

// --- deployer identity
mkdirSync(SECRETS_DIR, { recursive: true });
if (!existsSync(DEPLOYER_FILE)) {
  writeFileSync(DEPLOYER_FILE, JSON.stringify({ network: NET.chainId, mnemonic: generateMnemonic(256) }, null, 2), {
    mode: 0o600,
  });
}
const deployer = await deriveUnifiedAccount(JSON.parse(readFileSync(DEPLOYER_FILE, "utf8")).mnemonic, 0);
const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
console.log(`deployer ${deployer.cosmos} / ${deployer.evm}`);
console.log(`treasury ${treasury.address} / ${treasury.evmAddress}  <- vault owner`);

// 1. fund
if ((await uqor(deployer.cosmos)) === 0n) {
  const alice = members.find((m) => m.name === "alice")!;
  const signer = await directSignerFromPrivateKey(alice.classical.privateKey, "qor");
  const c = await TxClient.connect({ rpcEndpoint: NET.rpc, signer, rest: NET.rest, pqcKeypair: alice.pqc });
  const r = await c.bankSend(deployer.cosmos, [{ denom: NET.denom, amount: FUND_UQOR.toString() }]);
  c.disconnect();
  if (r.code !== 0) throw new Error(`fund: ${r.rawLog}`);
  console.log(`1. alice funded deployer ${Number(FUND_UQOR) / 1e6} QOR: ${r.transactionHash}`);
  await wait(6000);
} else console.log(`1. deployer has ${Number(await uqor(deployer.cosmos)) / 1e6} QOR`);

// 2. register PQC key (classical-signed bootstrap, with proof of possession)
const st = await fetchPqcStatus({ rest: NET.rest, address: deployer.cosmos });
if (!st.registered) {
  const pop = signProofOfPossession({ chainId: NET.chainId, account: deployer.cosmos, keypair: deployer.pqc });
  const msg = buildRegisterPqcKeyMsg(deployer.cosmos, { pqcKeypair: deployer.pqc, proofOfPossession: pop });
  console.log(`2. deployer registered PQC key: ${await ethNativeBroadcast(deployer, "classical", [msg])}`);
  await wait(6000);
} else console.log("2. deployer PQC key already registered");

// 3. EVM window: 300 blocks, 2 txs, sized for 3M gas at a 250 gwei cap each
let w = await evmWindowStatus({ rest: NET.rest, address: deployer.cosmos });
if (!w.found || !w.live || BigInt(w.remainingTxs) < 1n) {
  const maxTxs = 2n;
  const maxValue = evmWindowCost({ gas: 3_000_000n, maxFeePerGas: 250_000_000_000n }) * maxTxs;
  const msg = openEvmWindowMsg({ sender: deployer.cosmos, blocks: 300n, maxTxs, maxValue });
  console.log(`3. opened EVM window: ${await ethNativeBroadcast(deployer, "hybrid", [msg])}`);
  await wait(8000);
  w = await evmWindowStatus({ rest: NET.rest, address: deployer.cosmos });
}
console.log(`   window live=${w.live}, ${w.remainingBlocks} blocks, ${w.remainingTxs} txs left`);

// 4. deploy
const artifact = JSON.parse(readFileSync(join(process.cwd(), "contracts", "out", "ArgusVault.json"), "utf8"));
const evmAccount = privateKeyToAccount((deployer.privateKey.startsWith("0x") ? deployer.privateKey : "0x" + deployer.privateKey) as Hex);
const pub = createPublicClient({ chain: qorechainTestnet as any, transport: http(NET.evmRpc) });
const wallet = createWalletClient({ account: evmAccount, chain: qorechainTestnet as any, transport: http(NET.evmRpc) });
const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args: [treasury.evmAddress] });
console.log(`4. deploy tx ${hash}`);
const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
console.log(`   status ${receipt.status}, block ${receipt.blockNumber}, contract ${receipt.contractAddress}`);
const owner = await pub.readContract({ address: receipt.contractAddress!, abi: artifact.abi, functionName: "owner" });
console.log(`   owner() = ${owner}  (treasury ${treasury.evmAddress}) match=${String(owner).toLowerCase() === treasury.evmAddress}`);

const deployments = existsSync(DEPLOYMENTS_FILE) ? JSON.parse(readFileSync(DEPLOYMENTS_FILE, "utf8")) : {};
deployments.ArgusVault = {
  network: NET.chainId,
  evmChainId: 9800,
  address: receipt.contractAddress,
  owner,
  deployTx: hash,
  deployer: { cosmos: deployer.cosmos, evm: deployer.evm },
  block: receipt.blockNumber.toString(),
};
writeFileSync(DEPLOYMENTS_FILE, JSON.stringify(deployments, null, 2) + "\n");
