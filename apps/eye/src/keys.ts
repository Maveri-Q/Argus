// One recovery phrase -> both signing keys (as the Day-1 scripts derive them) and the QoreSeal encryption keys
// (key #0, as scripts/15-register-kem-keys.ts registered them), used to open sealed proposals.
import { deriveNativeAccount, derivePqcCanonical, generateMnemonic, validateMnemonic } from "@qorechain/sdk";
import { deriveSealKeys } from "@qorechain/qoreseal";
import type { MemberKeys } from "@argus/core";

export const newMnemonic = () => generateMnemonic(256);
export const isValidMnemonic = (m: string) => validateMnemonic(m.trim().toLowerCase().split(/\s+/).join(" "));

export async function deriveMember(mnemonic: string): Promise<MemberKeys> {
  const m = mnemonic.trim().toLowerCase().split(/\s+/).join(" ");
  const classical = await deriveNativeAccount(m);
  const pqc = derivePqcCanonical(classical.address, m);
  return {
    address: classical.address,
    classicalPublicKey: classical.publicKey,
    classicalPrivateKey: classical.privateKey,
    pqPublicKey: pqc.publicKey,
    pqSecretKey: pqc.secretKey,
    sealKeys: deriveSealKeys({ mnemonic: m, index: 0 }),
  };
}
