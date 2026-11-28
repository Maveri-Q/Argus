// Signed releases for the two web apps (Argus Eye and the dashboard). A hacked web app is how Bybit was robbed, so
// anyone can check that the live site is exactly a build of the code on GitHub, signed with Argus's ML-DSA-87
// release key.
//
//   npx tsx scripts/release.mts make     build both apps, write releases/<app>.json (every served file's SHA-256 and
//                                       one root hash), and sign the root with the release key (secrets/release.json,
//                                       made on first use, never printed). The public key is in releases/release-key.json.
//   npx tsx scripts/release.mts check    for each app: (1) the signature verifies with the published key, (2) a fresh
//                                       build from this checkout gives the same files, (3) the live site serves the
//                                       same files. Read-only. Prints PASS or what differs.
//
// The root hash is the SHA-256 of the lines "<sha256>  ./<path>" sorted by path, the same text as
//   cd apps/eye/dist && find . -type f | LC_ALL=C sort | xargs sha256sum --text
// so it can be checked without this script.
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { generatePqcKeypair, pqcSign, pqcVerify } from "@qorechain/sdk";

const APPS = {
  eye: { pkg: "@argus/eye", dist: "apps/eye/dist", url: "https://argus-eye.argus-qday.workers.dev" },
  dashboard: { pkg: "@argus/dashboard", dist: "apps/dashboard/dist", url: "https://argus-dashboard.argus-qday.workers.dev" },
} as const;
type App = keyof typeof APPS;
const KEY_FILE = "secrets/release.json";
const PUB_FILE = "releases/release-key.json";
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

interface Release {
  app: App;
  commit: string; // the source commit it was built from
  node: string;
  files: Record<string, string>; // "./path" -> sha256
  root: string;
  algorithm: "ML-DSA-87";
  signature: string; // hex, over message(app, commit, root)
}
const message = (app: string, commit: string, root: string) => new TextEncoder().encode(`argus-release-v1|${app}|${commit}|${root}`);

function filesOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out["./" + relative(dir, p).split("\\").join("/")] = sha(readFileSync(p));
    }
  };
  walk(dir);
  return out;
}
const rootOf = (files: Record<string, string>) =>
  sha(Object.keys(files).sort().map((p) => `${files[p]}  ${p}\n`).join(""));
const build = (app: App) => execSync(`pnpm --filter ${APPS[app].pkg} build`, { stdio: "pipe" });
const commit = () => execSync("git rev-parse HEAD").toString().trim();

const [cmd] = process.argv.slice(2);
if (cmd === "make") {
  if (execSync("git status --porcelain -- apps packages pnpm-lock.yaml").toString().trim())
    throw new Error("Commit the source first: a release names the commit it was built from.");
  if (!existsSync(KEY_FILE)) {
    const k = generatePqcKeypair();
    writeFileSync(KEY_FILE, JSON.stringify({ note: "Argus release key (ML-DSA-87). Never commit.", publicKey: hex(k.publicKey), secretKey: hex(k.secretKey) }, null, 2) + "\n");
    console.log(`made a new release key in ${KEY_FILE} (not printed)`);
  }
  const key = JSON.parse(readFileSync(KEY_FILE, "utf8"));
  mkdirSync("releases", { recursive: true });
  writeFileSync(PUB_FILE, JSON.stringify({ algorithm: "ML-DSA-87", publicKey: key.publicKey, sha256: sha(unhex(key.publicKey)), note: "Argus release key. The first copy you saw is the one to trust (trust on first use)." }, null, 2) + "\n");
  const c = commit();
  for (const app of Object.keys(APPS) as App[]) {
    build(app);
    const files = filesOf(APPS[app].dist);
    const root = rootOf(files);
    const sig = pqcSign(unhex(key.secretKey), message(app, c, root));
    const rel: Release = { app, commit: c, node: process.version, files, root, algorithm: "ML-DSA-87", signature: hex(sig) };
    writeFileSync(`releases/${app}.json`, JSON.stringify(rel, null, 2) + "\n");
    console.log(`${app}: ${Object.keys(files).length} files, root ${root}, signed`);
  }
  console.log(`release key fingerprint (SHA-256 of the public key): ${sha(unhex(key.publicKey))}`);
} else if (cmd === "check") {
  const pub = JSON.parse(readFileSync(PUB_FILE, "utf8"));
  console.log(`release key fingerprint: ${sha(unhex(pub.publicKey))}`);
  let ok = true;
  const line = (good: boolean, text: string) => { ok &&= good; console.log(`  ${good ? "PASS" : "FAIL"}  ${text}`); };
  for (const app of Object.keys(APPS) as App[]) {
    const rel: Release = JSON.parse(readFileSync(`releases/${app}.json`, "utf8"));
    console.log(`${app} (built from commit ${rel.commit.slice(0, 10)}):`);
    line(rootOf(rel.files) === rel.root, "the root hash matches the file list");
    line(pqcVerify(unhex(pub.publicKey), message(app, rel.commit, rel.root), unhex(rel.signature)), "ML-DSA-87 signature verifies with the published release key");
    build(app);
    const fresh = filesOf(APPS[app].dist);
    const diffBuild = Object.keys({ ...fresh, ...rel.files }).filter((p) => fresh[p] !== rel.files[p]);
    line(diffBuild.length === 0, diffBuild.length ? `a fresh build differs: ${diffBuild.slice(0, 5).join(", ")} (check out commit ${rel.commit.slice(0, 10)} first)` : "a fresh build from this checkout gives the same files");
    const live: string[] = [];
    for (const p of Object.keys(rel.files)) {
      // The host serves index.html at "/" (it redirects /index.html there).
      const path = p === "./index.html" ? "/" : p.slice(1);
      const got = await fetch(APPS[app].url + path, { cache: "no-store" });
      const body = new Uint8Array(await got.arrayBuffer());
      if (!got.ok || sha(body) !== rel.files[p]) live.push(`${path} (HTTP ${got.status})`);
    }
    line(live.length === 0, live.length ? `the live site differs: ${live.slice(0, 5).join(", ")}` : `the live site ${APPS[app].url} serves exactly these ${Object.keys(rel.files).length} files`);
  }
  console.log(ok ? "\nResult: PASS" : "\nResult: FAIL");
  process.exitCode = ok ? 0 : 1;
} else {
  console.log("usage: tsx scripts/release.mts make | check");
}
