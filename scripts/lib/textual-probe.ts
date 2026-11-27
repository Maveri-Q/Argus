// Dev helper: ask the chain (RPC abci_query) for the textual screens of an arbitrary body + fee.
import { TxRaw, AuthInfo, TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { SignMode } from "cosmjs-types/cosmos/tx/signing/v1beta1/signing";
import { BinaryWriter, BinaryReader } from "cosmjs-types/binary";
import { encodePubkey } from "@cosmjs/proto-signing";
import { encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { Any } from "cosmjs-types/google/protobuf/any";
export const PK = encodePubkey(encodeSecp256k1Pubkey(new Uint8Array([2, ...new Array(32).fill(1)])));
export async function screens(body: TxBody, fee: any, tip?: any) {
  const ai = AuthInfo.encode({ signerInfos: [{ publicKey: PK, modeInfo: { single: { mode: SignMode.SIGN_MODE_TEXTUAL } }, sequence: 0n }], fee, tip }).finish();
  const tx = TxRaw.encode({ bodyBytes: TxBody.encode(body).finish(), authInfoBytes: ai, signatures: [] }).finish();
  const w = new BinaryWriter();
  w.uint32(10).bytes(tx);
  w.uint32(34).bytes(Any.encode(PK).finish());
  const r = (await fetch(`https://rpc-testnet.qore.host/abci_query?path=%22/qorechain.pqc.v1.Textual/TextualSignDoc%22&data=0x${Buffer.from(w.finish()).toString("hex")}`).then((x) => x.json())) as any;
  const res = r.result.response;
  if (res.code !== 0) return { error: res.log as string, screens: [] as any[] };
  const rd = new BinaryReader(Buffer.from(res.value, "base64"));
  const out: any[] = [];
  while (rd.pos < rd.len) {
    const tag = rd.uint32();
    if (tag >>> 3 === 2) {
      const sr = new BinaryReader(rd.bytes()); const s: any = { title: "", content: "", indent: 0, expert: false };
      while (sr.pos < sr.len) { const t = sr.uint32(); const fn = t >>> 3; if (fn === 1) s.title = sr.string(); else if (fn === 2) s.content = sr.string(); else if (fn === 3) s.indent = sr.uint32(); else if (fn === 4) s.expert = sr.bool(); else sr.skipType(t & 7); }
      out.push(s);
    } else rd.skipType(tag & 7);
  }
  return { error: null, screens: out };
}
