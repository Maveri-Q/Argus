// Dev helper (TESTNET): put a "send QOR from the treasury" proposal on a relay and print the Eye link.
// Nothing is signed here. Usage: tsx scripts/13-make-proposal.ts [uqor] [to] [relayUrl] [eyeUrl]
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { toBase64 } from "@cosmjs/encoding";
import { makeTreasuryKey, multisigDirectAuthInfo, ChainSocket, fetchAccount, RelayClient, proposalFingerprint, type Proposal } from "../packages/argus-core/src/index.ts";
import { NET, loadMembersFile, loadMember } from "./lib/env.ts";
import { GAS_PRICE_UQOR } from "./lib/multisig-tx.ts";

const [amount = "100000", toArg, relayUrl = "http://localhost:8787", eyeUrl = "http://localhost:5173"] = process.argv.slice(2);
const file = loadMembersFile();
const members = await Promise.all(file.members.map(loadMember));
const treasury = makeTreasuryKey(members.map((m) => m.classical.publicKey), file.threshold);
const to = toArg ?? members.find((m) => m.name === "alice")!.classical.address;
const chain = new ChainSocket();
const acc = await fetchAccount(chain, treasury.address);
chain.close();
const gas = 300_000n;
const fee = { amount: [{ denom: NET.denom, amount: String(Math.ceil(Number(gas) * GAS_PRICE_UQOR)) }], gasLimit: gas, payer: "", granter: "" };
const p: Proposal = {
  v: 1, chainId: NET.chainId, treasury: treasury.address, accountNumber: acc.accountNumber.toString(), sequence: acc.sequence.toString(),
  bodyBytes: toBase64(TxBody.encode({ messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: treasury.address, toAddress: to, amount: [{ denom: NET.denom, amount }] }).finish() }], memo: "argus: made by scripts/13", timeoutHeight: 0n, extensionOptions: [], nonCriticalExtensionOptions: [] }).finish()),
  authInfoBytes: toBase64(AuthInfo.encode(multisigDirectAuthInfo(treasury.pubkey, [0, 1], acc.sequence, fee)).finish()),
  classicalSigners: [0, 1],
  title: `Send ${amount} uqor`,
};
const { id } = await new RelayClient(relayUrl).create(p);
console.log(`${eyeUrl}/#/p/${id}`);
console.log(`fingerprint: ${proposalFingerprint(p).words.join(" ")}`);
