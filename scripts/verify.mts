// npm run verify: read-only checks of everything Argus claims, against the live QoreChain testnet.
// Needs no keys and sends nothing. Anyone can run it from a fresh clone (pnpm install, then npm run verify).
//
// Where the data comes from:
//   - the qore CLI (@qorechain/qore-cli): feature switches, member key status, a contract read;
//   - the RPC node (abci_query over WebSocket, and /tx for raw transaction bytes);
//   - the REST API is not used for anything we check, because it re-encodes transactions.
// Every post-quantum signature in a treasury transaction is checked here again from the raw bytes on chain:
// the sign bytes are rebuilt the way the chain does (MultisigSignBytes) and each ML-DSA-87 signature is verified
// against the member keys the chain holds.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { fromBase64, toHex } from "@cosmjs/encoding";
import { pqcVerify } from "@qorechain/sdk";
import {
  ChainSocket, DEFAULT_RPC_WS, fetchAccount, fetchMemberSet, fetchKemKey, sealRecipients, RelayClient,
  PQCMultisigSignature, multisigBodyB0, multisigAuthInfoA0, multisigSignBytes, multisigSigners, addressBytes,
  toEvmAddress, xraySafeTx, summaryFromBytes, checkIntent, MULTISIG_SIG_TYPE_URL, ALGORITHM_ML_DSA_87, ML_DSA_87_SIGNATURE_SIZE,
} from "../packages/argus-core/src/index.ts";

const CHAIN_ID = "qorechain-diana";
const RPC_HTTP = "https://rpc-testnet.qore.host";
const RELAY = process.env.RELAY_URL ?? "https://argus-relay.argus-qday.workers.dev";
const VAULT = "0x9b5a797e9ed298f808e32912ed77516d67b238b7";
const ADDR = {
  alice: "qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm",
  carol: "qor1363lkyqztapj4ncf8wp8cp9vn3s5eflwgyxtuy",
  bob: "qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj",
  dave: "qor13c0kgm3uy9pz4ur7qljcm89mzc4l2nd6lazkpr",
} as const;
const MEMBERS = Object.entries(ADDR) as [string, string][];
const nameOf = (a: string) => MEMBERS.find(([, x]) => x === a)?.[0] ?? a.slice(0, 12);

// The first treasury (alice, carol, bob). bob lost his phone on 28 Nov, so alice and carol moved everything to a
// new treasury with dave (scripts/20-recover-lost-phone.ts). Both are checked: the old one's history, the new one now.
const OLD = { label: "old treasury", address: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", evm: "0x7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc", members: [ADDR.alice, ADDR.carol, ADDR.bob] };
const NEW = { label: "new treasury", address: "qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz", evm: "0x81e24fd46233ac48a78c3c03638045c406b07128", members: [ADDR.alice, ADDR.dave, ADDR.carol] };

// Treasury transactions approved with post-quantum signatures (docs/ADDRESSES.md).
const OLD_TXS: [string, string][] = [
  ["Day 1: first PQ multisig send", "4C77110C0778FB7C77849C5186516EE035D482E0508D752740B17A49CF75E267"],
  ["Day 2: treasury calls its EVM vault (cross-VM)", "B3D282635D9F6C540AC78E2F92751C6786723BAF39CA63A0682ED32690B03444"],
  ["Proposal flow (argus-core)", "322D408E18365DC7661E936CC76FCCAB2C6EB9CD77DC91EDE1A2327C726E65D2"],
  ["Day 3: two-device phone signing", "B1B1E24549FCF35EC773605C8E2749542E0D83CBD3D464928AEDAFE3884EA46A"],
  ["Sealed proposal (QoreSeal)", "35683B9BE1913955512369DA401E67818AA32C7378F85C3291214BAA1CECB7AE"],
  ["Intent Lock: signed intent in the memo", "6CD5B5E20C2DD9524B1B001F56437EDDF3A38640C6D74B6F002A86EDCA22E160"],
  ["Recovery 1: hand the vault to the new treasury (alice + carol)", "10DBDAA6C7327E8743648DBC48398E4AD9599759E89A251B55CDF6D9B2C8FEEC"],
  ["Recovery 2: move the funds to the new treasury (alice + carol)", "B3F2A0B3A6B04ABF05323E8C5071B9CF4A40E379733C07A2806D16696B8D6B6E"],
];
const NEW_TXS: [string, string][] = [
  ["Recovery 4: new treasury accepts the vault (carol + dave)", "7AFA5C4E328EBE394F2264529FAEF5686E548FB3B8E7ABD76E6A6A913E8D7E78"],
  ["Recovery 5: first payment after the recovery (carol + dave)", "DA1B069237DE00524D8D67FCE60B457C726FA74D35589FEEEC24A5DAD59C3695"],
];
// Transactions made after Intent Lock: the memo must hold the intent, it must match the bytes, and the proposer
// must be one of the members whose ML-DSA-87 signature is in the transaction.
const INTENT_TXS = new Set([
  "6CD5B5E20C2DD9524B1B001F56437EDDF3A38640C6D74B6F002A86EDCA22E160",
  "B3F2A0B3A6B04ABF05323E8C5071B9CF4A40E379733C07A2806D16696B8D6B6E",
  "DA1B069237DE00524D8D67FCE60B457C726FA74D35589FEEEC24A5DAD59C3695",
]);
// Setup transactions (key registrations, member set, vault deploy window).
const SETUP_TXS: [string, string][] = [
  ["alice registers ML-DSA-87 key", "4AAD70490685F45E3AC635109429D46265919534ED05F209F7FEB4703D1E23E2"],
  ["bob registers ML-DSA-87 key", "99D65218BFECBD5DC4A5E2598F116C42C307451F83DF77408B2F3835C2D2FE77"],
  ["carol registers ML-DSA-87 key", "B3D8AE38459B51E981318FE9E258217130739172AE254AB14407136A0439194C"],
  ["treasury registers 2-of-3 member set", "B49F49E8912DD29B05CCF468C7F3A2C2A8D943C237D74DAF771F056787CE13B5"],
  ["alice registers ML-KEM-1024 key", "0BCC99F8FF0FC3F037E3D0242C24CD71B8C4ADCF3BA21EA216569AD92F566A0C"],
  ["bob registers ML-KEM-1024 key", "FE9278FA98A27FC1ABE9204ED443C240D7BE74C60D033F0CBE45E567C8BE38B6"],
  ["carol registers ML-KEM-1024 key", "8BEF402DA6D88A3B19AD1BA2078067028989B4D66E37E2A1D3D757CF1D41015C"],
  ["dave registers ML-DSA-87 key (the Join code)", "22E642BF1610E4642E92FB25FD23C40ADA0F53C9D6828A6E7345B27D0173027A"],
  ["dave registers ML-KEM-1024 key (the Join code)", "133AF50AA2FAACC701BA7621BB22532D81203C67000F20EDAB1FC83719608944"],
  ["Recovery 3: new treasury registers alice, dave, carol", "B60A4E6B76183C78806C93285184BA127AD9992E5E1047AFDBF24C4000A50F14"],
];
// Attacks the chain refused in CheckTx. A refused tx never enters a block, so its hash must NOT be found.
const REFUSED_TXS: [string, string][] = [
  ["Q-Day: classical keys only (code 325)", "E6C41EA8306AC85B9C8ABB62BEA193F19D01D54D68BFAA73D4640D78BB48676B"],
  ["Below threshold: 1 of 2 PQ (code 323)", "8AD3B6E2A6F0C524613361B81606CB5EE980D0F834E5EA284BB48DFD52E57A5D"],
  ["Member swap, classical only (code 325)", "FE48A7AEEC23C33771C4EEE0733334CEAFE3A2914290E847CB68E0D8FDE7B336"],
  ["Member swap, 1 of 2 PQ (code 323)", "50A7734E3679A8C2C7610D0841E257C5B7116E4780E7514FF8063B16D4EA1F54"],
];

type Row = { area: string; check: string; ok: boolean; detail: string };
const rows: Row[] = [];
const check = async (area: string, name: string, fn: () => Promise<string> | string) => {
  try {
    rows.push({ area, check: name, ok: true, detail: await fn() });
  } catch (e: any) {
    rows.push({ area, check: name, ok: false, detail: e?.message ?? String(e) });
  }
};
const must = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };

const qoreBin = createRequire(import.meta.url).resolve("@qorechain/qore-cli/dist/bin.js");
const qore = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [qoreBin, ...args, "--json", "--timeout", "20000"], { encoding: "utf8" }));

async function rawTx(hash: string) {
  const r = await fetch(`${RPC_HTTP}/tx?hash=0x${hash}`).then((x) => x.json());
  if (r.error) return null;
  return { height: r.result.height as string, code: r.result.tx_result.code as number, raw: TxRaw.decode(fromBase64(r.result.tx)) };
}

const c = new ChainSocket(DEFAULT_RPC_WS);
try {
  // 1. The chain and its feature switches
  await check("chain", "Testnet qorechain-diana, PQ multisig features on", () => {
    const f = qore("features");
    must(f.chain_id === CHAIN_ID, `chain id is ${f.chain_id}`);
    const on = new Set(f.protocol_features.filter((x: any) => x.enabled).map((x: any) => x.name));
    const need = ["pqc-multisig", "pqc-possession-flag", "pqc-kem-registry", "multisig-signature-bound"];
    const off = need.filter((n) => !on.has(n));
    must(!off.length, `not enabled: ${off.join(", ")}`);
    return `height ${f.latest_block.height}; ${need.join(", ")} enabled`;
  });

  // 2. Members' post-quantum keys
  for (const [name, addr] of MEMBERS) {
    await check("members", `${name} has an ML-DSA-87 key, possession proven`, () => {
      const s = qore("pq", "status", addr).address_status;
      must(s.registered && s.algorithm === "ML-DSA-87" && s.possession_proven, JSON.stringify(s).slice(0, 120));
      return `${addr.slice(0, 12)}… registered, ${s.algorithm}, possession proven`;
    });
  }

  // 3 and 4. Each treasury: member set and classical key on chain; every PQ transaction verified from the raw bytes
  async function treasury(T: typeof OLD, txs: [string, string][]) {
    const ms = await fetchMemberSet(c, T.address);
    const acc = await fetchAccount(c, T.address);
    await check(T.label, "PQ member set: 2 of 3, ML-DSA-87, version 1", () => {
      must(ms, "no member set on chain");
      must(ms!.threshold === 2 && ms!.members.length === 3, `${ms!.threshold} of ${ms!.members.length}`);
      must(ms!.algorithmId === ALGORITHM_ML_DSA_87, `algorithm ${ms!.algorithmId}`);
      must(T.members.every((a, i) => ms!.members[i] === a), "members differ from the recorded ones");
      must(ms!.version === "1", `version ${ms!.version} (a member swap would change it)`);
      return `members ${ms!.members.map(nameOf).join(", ")}; ${ms!.publicKeys.length} keys of ${ms!.publicKeys[0].length} bytes; version ${ms!.version}`;
    });
    await check(T.label, "Classical key is a 2-of-3 multisig that hashes to the address; EVM form", () => {
      must(acc.multisig, "no multisig key on chain");
      must(acc.multisig!.value.threshold === "2" && acc.memberClassicalKeys.length === 3, "not 2 of 3");
      must(toEvmAddress(T.address).toLowerCase() === T.evm, toEvmAddress(T.address));
      return `account #${acc.accountNumber}, next sequence ${acc.sequence}, ${T.evm}`;
    });
    for (const [what, hash] of txs) {
      await check("PQ signatures", what, async () => {
        const t = await rawTx(hash);
        must(t, "not found on chain");
        must(t!.code === 0, `code ${t!.code}`);
        const body = TxBody.decode(t!.raw.bodyBytes);
        const auth = AuthInfo.decode(t!.raw.authInfoBytes);
        const ext = body.extensionOptions.filter((o) => o.typeUrl === MULTISIG_SIG_TYPE_URL);
        must(ext.length === 1, `${ext.length} PQ multisig extensions`);
        const first = body.messages[0];
        const sender = first.typeUrl === "/cosmos.bank.v1beta1.MsgSend" ? MsgSend.decode(first.value).fromAddress : null;
        must(auth.signerInfos.length === 1, "expected one signer (the treasury)");
        const seq = auth.signerInfos[0].sequence;
        const sig = PQCMultisigSignature.decode(ext[0].value);
        must(Number(sig.algorithmId) === ALGORITHM_ML_DSA_87, "not ML-DSA-87");
        const slots = multisigSigners(sig.bitmap, ms!.members.length);
        must(slots.length >= ms!.threshold && slots.length === sig.signatures.length, `${slots.length} signers`);
        const signBytes = multisigSignBytes(CHAIN_ID, acc.accountNumber, seq, addressBytes(T.address), multisigBodyB0(body), multisigAuthInfoA0(auth));
        slots.forEach((s, i) => {
          must(sig.signatures[i].length === ML_DSA_87_SIGNATURE_SIZE, "wrong signature size");
          must(pqcVerify(ms!.publicKeys[s], signBytes, sig.signatures[i]), `the signature of ${nameOf(ms!.members[s])} does not verify`);
        });
        if (sender) must(sender === T.address, `sent from ${sender}`);
        let extra = "";
        if (INTENT_TXS.has(hash)) {
          const sum = summaryFromBytes(t!.raw.bodyBytes, t!.raw.authInfoBytes);
          const ic = checkIntent(sum.memo, sum.messages, T.address, ms!.members.length);
          must(!ic.problems.length, ic.problems.join("; "));
          must(slots.includes(ic.intent!.proposer), `the proposer (member ${ic.intent!.proposer + 1}) did not sign`);
          extra = `; intent matches, signed by its proposer ${nameOf(ms!.members[ic.intent!.proposer])}`;
        }
        return `block ${t!.height}, seq ${seq}; ${slots.map((x) => nameOf(ms!.members[x])).join(" + ")} ML-DSA-87 verified${extra}`;
      });
    }
    return ms;
  }
  await treasury(OLD, OLD_TXS);
  const ms = await treasury(NEW, NEW_TXS);
  await check("recovery", "bob (lost phone) is not in the new member set; dave is", () => {
    must(ms && !ms.members.includes(ADDR.bob) && ms.members.includes(ADDR.dave), "member set is wrong");
    return "new set: alice, dave, carol";
  });

  // 5. Setup transactions exist and succeeded
  for (const [what, hash] of SETUP_TXS) {
    await check("setup", what, async () => {
      const t = await rawTx(hash);
      must(t, "not found on chain");
      must(t!.code === 0, `code ${t!.code}`);
      return `block ${t!.height}, code 0`;
    });
  }

  // 6. Refused attacks never made it into a block, and the member set did not change (checked in 3)
  for (const [what, hash] of REFUSED_TXS) {
    await check("refused attacks", what, async () => {
      must(!(await rawTx(hash)), "FOUND on chain: the attack was accepted");
      return "not in any block";
    });
  }

  // 7. The EVM vault is owned by the new treasury (handed over with Ownable2Step), and nothing is pending
  await check("cross-VM", "ArgusVault owner() is the new treasury, no handover pending", () => {
    const read = (fn: string) => {
      const r = qore("read-contract", "--to", VAULT, "--function", fn, "--returns", "address");
      must(!r.reverted, `call reverted: ${r.revert_reason}`);
      return String(r.decoded?.[0] ?? "").toLowerCase();
    };
    const owner = read("owner()");
    must(owner === NEW.evm, `owner is ${owner || "unknown"}`);
    must(/^0x0{40}$/.test(read("pendingOwner()")), "a handover is pending");
    return `${VAULT} owned by ${owner}`;
  });

  // 8. Sealed proposals: every member's encryption key on chain, and the relay's cards match it
  await check("QoreSeal", "All 3 new members can be sealed to (cards match the chain)", async () => {
    const relay = new RelayClient(RELAY);
    const infos = await Promise.all(ms!.members.map(async (address, i) => ({
      address, pqPublicKey: ms!.publicKeys[i], kem: await fetchKemKey(c, address),
      card: (await relay.card(address).catch(() => null))?.card ?? null,
    })));
    const { recipients, problems } = sealRecipients(CHAIN_ID, infos);
    must(!problems.length, problems.join("; "));
    return `${recipients.length} of 3 ML-KEM-1024 keys on chain, cards checked`;
  });

  // 9. Local checks on real Ethereum data (no chain needed)
  await check("Safe X-Ray", "Real hacks: DO NOT SIGN for all 4", () => {
    const files = ["bybit-2025-02-21", "wazirx-2024-07-18", "radiant-2024-10-16-arbitrum", "radiant-2024-10-16-bsc"];
    const stopped = files.filter((f) => JSON.parse(readFileSync(`fixtures/hacks/${f}.json`, "utf8")).safeTransactions.every((t: any) => xraySafeTx(t).verdict === "DO NOT SIGN"));
    must(stopped.length === files.length, `stopped ${stopped.length} of ${files.length}`);
    return `${stopped.length} of ${files.length} (Bybit, WazirX, Radiant x2)`;
  });
  await check("Safe X-Ray", "Real normal Safe txs: same false-alarm count as the README", () => {
    const items = JSON.parse(readFileSync("fixtures/normal-safe-txs.json", "utf8")).items;
    const stop = items.filter((i: any) => xraySafeTx(i.safeTx).verdict === "DO NOT SIGN").length;
    const review = items.filter((i: any) => xraySafeTx(i.safeTx).verdict === "REVIEW").length;
    must(items.length === 51 && stop === 0 && review === 6, `DO NOT SIGN ${stop}, REVIEW ${review} of ${items.length}`);
    return `DO NOT SIGN on ${stop} of ${items.length}; REVIEW on ${review} (the owner and threshold changes)`;
  });
} finally {
  c.close();
}

// Print
const w = Math.max(...rows.map((r) => r.check.length));
let area = "";
for (const r of rows) {
  if (r.area !== area) console.log(`\n${(area = r.area).toUpperCase()}`);
  console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.check.padEnd(w)}  ${r.detail}`);
}
const failed = rows.filter((r) => !r.ok).length;
console.log(`\n${rows.length - failed} of ${rows.length} PASS${failed ? `, ${failed} FAIL` : ""}. Read-only: nothing was signed or sent.`);
if (failed) process.exitCode = 1;
