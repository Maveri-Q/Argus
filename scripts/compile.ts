// Compile contracts/src/*.sol with solc-js 0.8.28 (same version the QoreChain workshops use).
// Output: contracts/out/<Name>.json with abi + bytecode.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const solc = require("solc");

const root = process.cwd();
const srcDir = join(root, "contracts", "src");
const outDir = join(root, "contracts", "out");
mkdirSync(outDir, { recursive: true });

const sources: Record<string, { content: string }> = {};
for (const f of readdirSync(srcDir).filter((f) => f.endsWith(".sol"))) {
  sources[`contracts/src/${f}`] = { content: readFileSync(join(srcDir, f), "utf8") };
}

function findImports(path: string) {
  try {
    const resolved = require.resolve(path);
    return { contents: readFileSync(resolved, "utf8") };
  } catch {
    const local = join(root, path);
    if (existsSync(local)) return { contents: readFileSync(local, "utf8") };
    return { error: `not found: ${path}` };
  }
}

const input = {
  language: "Solidity",
  sources,
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "cancun",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};

const out = JSON.parse(solc.compile(JSON.stringify(input), { import: findImports }));
const errors = (out.errors ?? []).filter((e: any) => e.severity === "error");
for (const e of out.errors ?? []) console.error(e.formattedMessage);
if (errors.length) process.exit(1);

for (const [file, contracts] of Object.entries<any>(out.contracts)) {
  if (!file.startsWith("contracts/src/")) continue;
  for (const [name, c] of Object.entries<any>(contracts)) {
    const artifact = { contractName: name, compiler: solc.version(), abi: c.abi, bytecode: "0x" + c.evm.bytecode.object };
    writeFileSync(join(outDir, `${name}.json`), JSON.stringify(artifact, null, 2));
    console.log(`${name}: ${c.evm.deployedBytecode.object.length / 2} bytes deployed`);
  }
}
void dirname;
