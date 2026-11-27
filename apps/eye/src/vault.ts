// The member's recovery phrase, encrypted on this phone. One phrase gives both keys
// (secp256k1 for round 2, ML-DSA-87 for round 1), so it is the only secret we store.
// PBKDF2-SHA256 (600,000 rounds) turns the passphrase into an AES-GCM-256 key. All WebCrypto, nothing sent anywhere.
const DB = "argus-eye";
const STORE = "vault";
const ROUNDS = 600_000;

export interface VaultRecord {
  v: 1;
  address: string;
  salt: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: Uint8Array<ArrayBuffer>;
  createdAt: string;
}

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function keyFrom(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const loadVault = (): Promise<VaultRecord | undefined> => tx("readonly", (s) => s.get("member") as IDBRequest<VaultRecord | undefined>);

export async function saveVault(mnemonic: string, address: string, passphrase: string): Promise<void> {
  if (passphrase.length < 10) throw new Error("Use a passphrase of at least 10 characters.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFrom(passphrase, salt), new TextEncoder().encode(mnemonic)));
  const rec: VaultRecord = { v: 1, address, salt, iv, ciphertext: ct, createdAt: new Date().toISOString() };
  await tx("readwrite", (s) => s.put(rec, "member"));
}

export async function unlockVault(passphrase: string): Promise<string> {
  const rec = await loadVault();
  if (!rec) throw new Error("No key on this phone yet.");
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, await keyFrom(passphrase, rec.salt), rec.ciphertext);
    return new TextDecoder().decode(pt);
  } catch {
    throw new Error("Wrong passphrase.");
  }
}

export const wipeVault = () => tx("readwrite", (s) => s.delete("member"));
