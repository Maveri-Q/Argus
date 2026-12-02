// Proof: check every transaction a treasury ever signed, from the raw bytes the chain sends, in this process.
// The dashboard runs it in the browser (the "Check it yourself" page); scripts/verify.mts does the same in Node.
//
// How it finds the transactions: the chain tags each transaction with its signer's address and transaction number
// (tx.acc_seq = "address/sequence"). Asking for every number from 0 to the treasury's next one finds every
// transaction it signed, with no list from us.
//
// What it checks for each one: the sign bytes are rebuilt the way the chain does (MultisigSignBytes), and each
// ML-DSA-87 signature is verified against the member keys the chain holds. If the memo holds an Intent Lock
// sentence, it must match what the bytes do, and its proposer must be one of the signers.
import { TxRaw, TxBody, AuthInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { fromBase64 } from "@cosmjs/encoding";
import { pqcVerify } from "@qorechain/sdk";
import { ChainSocket, fetchAccount, fetchMemberSet, addressBytes, type ChainMemberSet } from "./chain.ts";
import { multisigBodyB0, multisigAuthInfoA0, multisigSignBytes, multisigSigners, MULTISIG_SIG_TYPE_URL, ALGORITHM_ML_DSA_87, ML_DSA_87_SIGNATURE_SIZE } from "./multisig.ts";
import { PQCMultisigSignature } from "./proto/multisig.ts";
import { summaryFromBytes, describeIntent } from "./decode.ts";
import { checkIntent } from "./intent.ts";

export interface ProofRow {
  sequence: number;
  hash: string;
  height: string;
  code: number;
  what: string; // what the bytes do, in words
  kind: "pq" | "classical-setup" | "failed";
  signers: number[]; // member slots whose ML-DSA-87 signature verified
  verified: number; // signatures verified here
  intent?: string; // the Intent Lock check, in words
  problems: string[]; // empty = all good
}

/** Check one raw transaction signed by `treasury` at `sequence`. Pure: no network. */
export function proveTx(raw: Uint8Array, o: { chainId: string; treasury: string; accountNumber: bigint; sequence: bigint; members: ChainMemberSet }): Omit<ProofRow, "hash" | "height" | "code"> {
  const problems: string[] = [];
  const tx = TxRaw.decode(raw);
  const body = TxBody.decode(tx.bodyBytes);
  const auth = AuthInfo.decode(tx.authInfoBytes);
  const sum = summaryFromBytes(tx.bodyBytes, tx.authInfoBytes);
  const what = sum.messages.map(describeIntent).join("; ");
  const ext = body.extensionOptions.filter((x) => x.typeUrl === MULTISIG_SIG_TYPE_URL);
  const row = { sequence: Number(o.sequence), what, signers: [] as number[], verified: 0, problems };
  if (ext.length === 0) {
    // Only the treasury's first transaction may lack post-quantum signatures: it registers the member set.
    if (o.sequence !== 0n || !body.messages.some((m) => /MsgRegisterPQCMultisig$/.test(m.typeUrl))) problems.push("no post-quantum signatures, and it is not the member-set setup");
    return { ...row, kind: "classical-setup" };
  }
  if (ext.length !== 1) problems.push(`${ext.length} post-quantum multisig extensions`);
  if (auth.signerInfos.length !== 1 || auth.signerInfos[0].sequence !== o.sequence) problems.push("the signer info does not match this transaction number");
  const sig = PQCMultisigSignature.decode(ext[0].value);
  if (Number(sig.algorithmId) !== ALGORITHM_ML_DSA_87) problems.push("not ML-DSA-87");
  const slots = multisigSigners(sig.bitmap, o.members.publicKeys.length);
  if (slots.length !== sig.signatures.length) problems.push("bitmap and signature count differ");
  if (slots.length < o.members.threshold) problems.push(`${slots.length} signers, ${o.members.threshold} needed`);
  const signBytes = multisigSignBytes(o.chainId, o.accountNumber, o.sequence, addressBytes(o.treasury), multisigBodyB0(body), multisigAuthInfoA0(auth));
  slots.forEach((s, i) => {
    const sg = sig.signatures[i];
    let ok = false;
    try { ok = !!sg && sg.length === ML_DSA_87_SIGNATURE_SIZE && pqcVerify(o.members.publicKeys[s], signBytes, sg); } catch { ok = false; }
    if (ok) { row.signers.push(s); row.verified++; } else problems.push(`member ${s + 1}'s signature does not verify`);
  });
  let intent: string | undefined;
  const ic = checkIntent(sum.memo, sum.messages, o.treasury, o.members.publicKeys.length);
  if (ic.intent) {
    if (ic.problems.length) problems.push(...ic.problems);
    else if (!slots.includes(ic.intent.proposer)) problems.push(`the proposer (member ${ic.intent.proposer + 1}) did not sign`);
    else intent = `Intent Lock: member ${ic.intent.proposer + 1} wrote "${ic.intent.sentence}", and the bytes do exactly that`;
  }
  return { ...row, kind: "pq", intent };
}

/**
 * Every transaction the treasury signed, checked one by one. Calls onRow as each finishes, so a page can show
 * progress. The member keys are the ones on chain now: Argus treasuries never change their member set (a lost
 * phone means a new treasury), and a changed set would show here as signatures that no longer verify.
 */
export async function proveTreasury(c: ChainSocket, chainId: string, treasury: string, onRow: (r: ProofRow) => void = () => {}): Promise<{ members: ChainMemberSet; rows: ProofRow[]; nextSequence: bigint }> {
  const [acc, members] = await Promise.all([fetchAccount(c, treasury), fetchMemberSet(c, treasury)]);
  if (!members) throw new Error("This address has no post-quantum member set on chain.");
  const rows: ProofRow[] = [];
  for (let s = 0n; s < acc.sequence; s++) {
    const r = await c.call("tx_search", { query: `tx.acc_seq='${treasury}/${s}'`, prove: false, page: "1", per_page: "5", order_by: "asc" });
    const t = r.txs?.[0];
    let row: ProofRow;
    if (!t) row = { sequence: Number(s), hash: "", height: "", code: -1, what: "", kind: "failed", signers: [], verified: 0, problems: ["the chain did not return this transaction"] };
    else {
      const code = Number(t.tx_result?.code ?? 0);
      const base = { hash: String(t.hash), height: String(t.height), code };
      try {
        row = { ...base, ...proveTx(fromBase64(t.tx), { chainId, treasury, accountNumber: acc.accountNumber, sequence: s, members }) };
      } catch (e: any) {
        row = { ...base, sequence: Number(s), what: "", kind: "failed", signers: [], verified: 0, problems: [`could not decode it: ${e.message}`] };
      }
      if (code !== 0) row.problems.push(`the chain says it failed (code ${code})`);
    }
    rows.push(row);
    onRow(row);
  }
  return { members, rows, nextSequence: acc.sequence };
}
