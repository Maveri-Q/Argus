// Shared settings and secret loading for scripts. TESTNET ONLY.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveNativeAccount, derivePqcCanonical } from "@qorechain/sdk";

export const NET = {
  chainId: "qorechain-diana",
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  denom: "uqor",
  explorer: "https://explore.qore.network",
} as const;

export const SECRETS_DIR = join(process.cwd(), "secrets");
export const MEMBERS_FILE = join(SECRETS_DIR, "members.json");

export interface MemberSecret {
  name: string;
  mnemonic: string;
}

export interface MembersFile {
  network: string;
  threshold: number;
  members: MemberSecret[];
}

export function loadMembersFile(): MembersFile {
  if (!existsSync(MEMBERS_FILE)) {
    throw new Error("secrets/members.json not found. Run `pnpm keys` first.");
  }
  const f = JSON.parse(readFileSync(MEMBERS_FILE, "utf8")) as MembersFile;
  if (f.network !== NET.chainId) throw new Error(`members.json is for ${f.network}, not ${NET.chainId}`);
  return f;
}

/** Everything a member needs to sign: classical secp256k1 key + ML-DSA-87 key, both from one mnemonic. */
export async function loadMember(m: MemberSecret) {
  const classical = await deriveNativeAccount(m.mnemonic);
  const pqc = derivePqcCanonical(classical.address, m.mnemonic);
  return { name: m.name, mnemonic: m.mnemonic, classical, pqc };
}

export type LoadedMember = Awaited<ReturnType<typeof loadMember>>;
