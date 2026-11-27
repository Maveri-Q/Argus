// The chain's own reading of a transaction (SIGN_MODE_TEXTUAL / ADR-050), and our prediction of it.
//
// The phone asks the chain (qorechain.pqc.v1.Textual/TextualSignDoc) to render the proposal's body with the
// chain's own codecs. Separately, it predicts the exact same lines from its own decode, using the rules
// copied from cosmossdk.io/x/tx v0.14.0 signing/textual (the version qorechain-core uses). The two must match
// line for line, including "Hash of raw bytes", which is a SHA-256 over the exact bytes the node rendered.
// Any line we cannot predict (an unknown message, a new field) is a mismatch, so the phone refuses.
//
// The chain refuses multisig signer infos here ("public_key is required"), so we ask with a stand-in
// single signer (a fixed, keyless public key). The messages, memo, fee and timeout are the real ones.
import { TxBody, AuthInfo, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { BinaryReader, BinaryWriter } from "cosmjs-types/binary";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { Any } from "cosmjs-types/google/protobuf/any";
import { encodePubkey } from "@cosmjs/proto-signing";
import { encodeSecp256k1Pubkey, pubkeyToAddress } from "@cosmjs/amino";
import { toHex } from "@cosmjs/encoding";
import { sha256 } from "@noble/hashes/sha2.js";
import { qorechainTypes } from "@qorechain/sdk";
import { MsgRegisterPQCMultisig } from "./proto/multisig.ts";
import { MSG_SEND, MSG_CROSSVM_CALL, MSG_REGISTER_PQC_MULTISIG } from "./decode.ts";
import type { ChainSocket } from "./chain.ts";

export interface Screen {
  title: string;
  content: string;
  indent: number;
  expert: boolean;
}

/** A fixed stand-in public key (0x02 followed by 32 bytes of 0x01). Nobody signs with it. */
const STAND_IN_KEY = new Uint8Array([2, ...new Array(32).fill(1)]);
const STAND_IN = encodeSecp256k1Pubkey(STAND_IN_KEY);
const STAND_IN_ANY = encodePubkey(STAND_IN);

/** Build the textual request for a body + fee, with the stand-in signer. */
export function textualRequest(bodyBytes: Uint8Array, realAuthInfoBytes: Uint8Array): { request: Uint8Array; authInfoBytes: Uint8Array } {
  const real = AuthInfo.decode(realAuthInfoBytes);
  const authInfoBytes = AuthInfo.encode({
    signerInfos: [{ publicKey: STAND_IN_ANY, modeInfo: { single: { mode: SignMode.SIGN_MODE_TEXTUAL } }, sequence: 0n }],
    fee: real.fee,
    tip: real.tip,
  }).finish();
  const tx = TxRaw.encode({ bodyBytes, authInfoBytes, signatures: [] }).finish();
  // QueryTextualSignDocRequest { tx_bytes = 1; public_key = 4 } (account number and sequence left at 0)
  const request = new BinaryWriter().uint32(10).bytes(tx).uint32(34).bytes(Any.encode(STAND_IN_ANY).finish()).finish();
  return { request, authInfoBytes };
}

export function parseTextualResponse(value: Uint8Array): Screen[] {
  const rd = new BinaryReader(value);
  const out: Screen[] = [];
  while (rd.pos < rd.len) {
    const tag = rd.uint32();
    if (tag >>> 3 !== 2) {
      rd.skipType(tag & 7);
      continue;
    }
    const sr = new BinaryReader(rd.bytes());
    const s: Screen = { title: "", content: "", indent: 0, expert: false };
    while (sr.pos < sr.len) {
      const t = sr.uint32();
      switch (t >>> 3) {
        case 1: s.title = sr.string(); break;
        case 2: s.content = sr.string(); break;
        case 3: s.indent = sr.uint32(); break;
        case 4: s.expert = sr.bool(); break;
        default: sr.skipType(t & 7);
      }
    }
    out.push(s);
  }
  return out;
}

/** Ask the chain to render the body. */
export async function chainScreens(c: ChainSocket, bodyBytes: Uint8Array, authInfoBytes: Uint8Array): Promise<Screen[]> {
  const { request } = textualRequest(bodyBytes, authInfoBytes);
  return parseTextualResponse(await c.query("/qorechain.pqc.v1.Textual/TextualSignDoc", request));
}

// ---- the rules, copied from cosmossdk.io/math v1.5.3 and cosmossdk.io/x/tx v0.14.0

/** math.FormatInt: thousands separated by ' (an apostrophe). */
export function formatInt(v: string): string {
  let sign = "";
  if (v.startsWith("-")) {
    sign = "-";
    v = v.slice(1);
  }
  if (v.length > 1) v = v.replace(/^0+/, "") || "0"; // Go: TrimLeft "0" (TrimLeft("000","0") == "", but len>1 guard keeps "0")
  if (!/^\d+$/.test(v)) throw new Error(`not an integer: ${v}`);
  if (v.length <= 3) return sign + v;
  const head = v.length % 3;
  const groups = [];
  if (head) groups.push(v.slice(0, head));
  for (let i = head; i < v.length; i += 3) groups.push(v.slice(i, i + 3));
  return sign + groups.join("'");
}

/** math.FormatDec on an integer amount shifted left by `exp` decimal places. */
function formatScaled(amount: string, exp: number): string {
  const s = amount.padStart(exp + 1, "0");
  const intPart = formatInt(s.slice(0, s.length - exp));
  const dec = s.slice(s.length - exp).replace(/0+$/, "");
  return dec ? `${intPart}.${dec}` : intPart;
}

/** Display units the chain knows (bank metadata). uqor -> qor, 6 decimals. Others: as is. */
const DISPLAY: Record<string, { display: string; exp: number }> = { uqor: { display: "qor", exp: 6 } };

export function formatCoinTextual(c: { denom: string; amount: string }): string {
  const d = DISPLAY[c.denom];
  if (!d) return `${formatScaled(c.amount, 0)} ${c.denom}`;
  return `${formatScaled(c.amount, d.exp)} ${d.display}`;
}

/** FormatCoins: ", " joined, sorted by display denom; "zero" for none. */
export function formatCoinsTextual(cs: { denom: string; amount: string }[]): string {
  if (cs.length === 0) return "zero";
  const f = cs.map(formatCoinTextual);
  return f
    .map((s, i) => ({ s, i, d: s.split(" ")[1] }))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i))
    .map((x) => x.s)
    .join(", ");
}

/** textual toHex: upper case, a space after every 4 hex digits. */
export function bytesHex(b: Uint8Array): string {
  return toHex(b).toUpperCase().replace(/(.{4})(?=.)/g, "$1 ");
}
/** bytes: up to 35 shown as hex, longer as SHA-256=<hex of hash>. */
export function formatBytes(b: Uint8Array): string {
  return b.length <= 35 ? bytesHex(b) : "SHA-256=" + bytesHex(sha256(b));
}

/** getHash: SHA-256( BE64(len body) ‖ body ‖ BE64(len authInfo) ‖ authInfo ), lower-case hex. */
export function hashOfRawBytes(body: Uint8Array, authInfo: Uint8Array): string {
  const b = new Uint8Array(16 + body.length + authInfo.length);
  const dv = new DataView(b.buffer);
  dv.setBigUint64(0, BigInt(body.length));
  b.set(body, 8);
  dv.setBigUint64(8 + body.length, BigInt(authInfo.length));
  b.set(authInfo, 16 + body.length);
  return toHex(sha256(b));
}

/** "Public keys: 3 Bytes" ... "End of Public keys", the repeated-field layout. */
function repeatedBytes(title: string, items: Uint8Array[], indent: number): Screen[] {
  if (!items.length) return [];
  const out: Screen[] = [{ title, content: `${items.length} Bytes`, indent, expert: false }];
  items.forEach((b, i) => out.push({ title: `${title} (${i + 1}/${items.length})`, content: formatBytes(b), indent: indent + 1, expert: false }));
  out.push({ title: "", content: `End of ${title}`, indent, expert: false });
  return out;
}
const line = (title: string, content: string, indent: number, expert = false): Screen => ({ title, content, indent, expert });

/** Our prediction for one message. Throws for anything we cannot predict. */
function messageScreens(a: { typeUrl: string; value: Uint8Array }, indent: number): Screen[] {
  const out: Screen[] = [];
  switch (a.typeUrl) {
    case MSG_SEND: {
      const m = MsgSend.decode(a.value);
      if (m.fromAddress) out.push(line("From address", m.fromAddress, indent));
      if (m.toAddress) out.push(line("To address", m.toAddress, indent));
      if (m.amount.length) out.push(line("Amount", formatCoinsTextual(m.amount), indent));
      return out;
    }
    case MSG_CROSSVM_CALL: {
      const m = qorechainTypes.crossvm.MsgCrossVMCall.decode(a.value);
      if (m.sender) out.push(line("Sender", m.sender, indent));
      if (m.sourceVm) out.push(line("Source vm", m.sourceVm, indent));
      if (m.targetVm) out.push(line("Target vm", m.targetVm, indent));
      if (m.targetContract) out.push(line("Target contract", m.targetContract, indent));
      if (m.payload.length) out.push(line("Payload", formatBytes(m.payload), indent));
      if (m.funds.length) out.push(line("Funds", formatCoinsTextual(m.funds), indent));
      if (m.async) out.push(line("Async", "True", indent));
      if (String(m.asyncGasLimit) !== "0") out.push(line("Async gas limit", formatInt(String(m.asyncGasLimit)), indent));
      if (String(m.asyncMaxFactor) !== "0") out.push(line("Async max factor", formatInt(String(m.asyncMaxFactor)), indent));
      return out;
    }
    case MSG_REGISTER_PQC_MULTISIG: {
      const m = MsgRegisterPQCMultisig.decode(a.value);
      if (m.sender) out.push(line("Sender", m.sender, indent));
      if (Number(m.algorithmId)) out.push(line("Algorithm id", formatInt(String(m.algorithmId)), indent));
      if (m.threshold) out.push(line("Threshold", formatInt(String(m.threshold)), indent));
      out.push(...repeatedBytes("Public keys", m.publicKeys, indent));
      out.push(...repeatedBytes("Proofs of possession", m.proofsOfPossession, indent));
      return out;
    }
    default:
      throw new Error(`Argus cannot predict the chain's text for ${a.typeUrl}`);
  }
}

/** Every line we expect the chain to show for this body + fee (with the stand-in signer). */
export function expectedScreens(chainId: string, bodyBytes: Uint8Array, realAuthInfoBytes: Uint8Array): Screen[] {
  const { authInfoBytes } = textualRequest(bodyBytes, realAuthInfoBytes);
  const body = TxBody.decode(bodyBytes);
  const auth = AuthInfo.decode(authInfoBytes);
  if (body.extensionOptions.length || body.nonCriticalExtensionOptions.length) throw new Error("Argus does not predict extension options");
  if (auth.tip) throw new Error("Argus does not predict tips");
  const out: Screen[] = [line("Chain id", chainId, 0)];
  out.push(line("Address", pubkeyToAddress(STAND_IN, "qor"), 0, true));
  out.push(line("Public key", "/cosmos.crypto.secp256k1.PubKey", 0, true));
  out.push(line("Key", bytesHex(STAND_IN_KEY), 1, true));
  const n = body.messages.length;
  if (n) {
    out.push(line("", `This transaction has ${n} Message${n === 1 ? "" : "s"}`, 0));
    body.messages.forEach((m, i) => {
      out.push(line(`Message (${i + 1}/${n})`, m.typeUrl, 1));
      out.push(...messageScreens(m, 2));
    });
    out.push(line("", "End of Message", 0));
  }
  if (body.memo) out.push(line("Memo", body.memo, 0));
  const fee = auth.fee!;
  if (fee.amount.length) out.push(line("Fees", formatCoinsTextual(fee.amount), 0));
  if (fee.payer) out.push(line("Fee payer", fee.payer, 0, true));
  if (fee.granter) out.push(line("Fee granter", fee.granter, 0, true));
  if (fee.gasLimit) out.push(line("Gas limit", formatInt(fee.gasLimit.toString()), 0, true));
  if (body.timeoutHeight) out.push(line("Timeout height", formatInt(body.timeoutHeight.toString()), 0, true));
  out.push(line("Hash of raw bytes", hashOfRawBytes(bodyBytes, authInfoBytes), 0, true));
  return out;
}

/** Line-by-line differences, in plain words. Empty = the chain reads it exactly as we do. */
export function compareScreens(expected: Screen[], actual: Screen[]): string[] {
  const out: string[] = [];
  const fmt = (s?: Screen) => (s ? `${s.expert ? "[expert] " : ""}${"  ".repeat(s.indent)}${s.title}${s.title ? ": " : ""}${s.content}` : "(nothing)");
  for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
    const e = expected[i], a = actual[i];
    if (!e || !a || e.title !== a.title || e.content !== a.content || e.indent !== a.indent || e.expert !== a.expert)
      out.push(`line ${i + 1}: we expect "${fmt(e)}", the chain shows "${fmt(a)}"`);
  }
  return out;
}

/** The whole check the phone runs. ok=false means: do not sign. */
export async function checkWithChain(
  c: ChainSocket,
  chainId: string,
  bodyBytes: Uint8Array,
  authInfoBytes: Uint8Array,
): Promise<{ ok: boolean; problems: string[]; chain: Screen[] }> {
  let expected: Screen[];
  try {
    expected = expectedScreens(chainId, bodyBytes, authInfoBytes);
  } catch (e: any) {
    return { ok: false, problems: [e.message], chain: [] };
  }
  let chain: Screen[];
  try {
    chain = await chainScreens(c, bodyBytes, authInfoBytes);
  } catch (e: any) {
    return { ok: false, problems: [`the chain could not read it: ${e.message}`], chain: [] };
  }
  const problems = compareScreens(expected, chain);
  return { ok: problems.length === 0, problems, chain };
}
