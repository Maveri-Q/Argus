# ARGUS — Build Brief for Claude Code

> **Read this whole file before writing any code.** It is the complete hand-off from a planning session.
> It explains the hackathon, the competition, the product, the exact cryptography, the build order,
> and the rules you must follow. When something here says **VERIFY**, do not trust it — check it
> against the source named before relying on it.

---

## 0. TL;DR (read this if nothing else)

**Argus is a post-quantum multisig treasury ("Safe for QoreChain") that cannot be lied to.**

- A team shares one wallet. Moving money needs **k-of-n approvals** (e.g. 2 of 3).
- It uses QoreChain's **native `pqc-multisig` module** (shipped 12 Nov 2026): every approval is an
  **ML-DSA-87** (NIST FIPS 204) post-quantum signature, enforced by the chain itself. Stolen classical
  (ECDSA/secp256k1) keys are useless.
- **Each signer's phone decodes the exact bytes it signs, by itself**, cross-checks them with the
  chain's own decoder, and shows a **4-word fingerprint** of those bytes. Signers read the words to
  each other. If words differ → something was tampered with → nobody signs.
- The multisig can **own EVM contracts** (admin/owner/proxy-admin/token treasury) via `MsgCrossVMCall`.
- **Hack Replay**: we feed the *real, public* Bybit / Radiant / WazirX attack transactions into Argus's
  checker and show it flags every one. Headline: *"Tested against $1.8B of real attacks."*

Name meaning: Argus Panoptes, the hundred-eyed giant who was never caught off guard — many
independent eyes guarding one treasury.

**Deadline: 2 December 2026, 23:59 UTC.** Today the plan starts 27 Nov. That is ~6 days. Solo builder.

---

## 1. Who you are working with

- **Builder:** Maverick, a cybersecurity student in Nigeria. Solo team.
- **Communication style he wants:** direct, casual, plain language, short explanations. No walls of text.
  Explain *what* you did and *why* in a few lines. Ask before anything irreversible.
- His machine OS / Node version are **unknown** — detect them (`node -v`, `uname -a` or `ver`) and ask if needed.
- He will run commands on his machine; you write the code. Give him exact copy-paste commands when he must act
  (registration, faucet, wallet).

---

## 2. The hackathon (facts)

**"Build Before Q-Day: The QoreChain Developer Fest"** — https://build.qorechain.io

- Building: 4 Nov → **2 Dec 2026 23:59 UTC**. Checks 3–5 Dec. Judging 6–15 Dec. Winners at live show 16 Dec.
- Workshop 4 (protocol building + submission clinic): **27 Nov 2026, 16:30 UTC** — attend; ask the Cross-VM prize amount.
- Rules/prizes/dates "are not final and may still change" — re-check https://build.qorechain.io/rules and /prizes before submitting.

### Required submission (all mandatory)
1. Public GitHub repo.
2. README that **credits every open-source library, QoreChain kit, and template used**.
3. A featured image.
4. A video **≤ 3 minutes**.
5. The **QoreChain testnet address(es)** the project uses (listed on the project page).
6. Code under **MIT or Apache-2.0**, with the LICENSE file in the repo.
7. Built during the event — **only commits from 4 Nov count**. Copied projects are disqualified.

### Registration (Maverick must do this himself)
Registration is complete only when **GitHub, X, and a QoreX testnet address** are all connected at
https://build.qorechain.io/register. 18+. One GitHub account per person.

### Judging rubric (same five criteria for every category)
| Criterion | Weight |
|---|---|
| Works as described | 25% |
| QoreChain tech usage, **verified in the repo and on chain** | 25% |
| Post-quantum correctness and security | 20% |
| Originality | 15% |
| Clarity, UX and documentation | 15% |

How "verified" works (from the FAQ):
- **Kits are verified by package names in dependency files** (`package.json` etc.). Include every kit we use as a real dependency.
- **Features are verified by transactions from the addresses listed on the project page** (plus the linked QoreX address). Transactions from unlisted addresses don't count. List every address we use.
- Some items are checked by hand by jurors (create-qorechain-dapp, Solidity PQC verify/key status).
- No audit upload field: jurors read `docs/audit/` or `docs/AUDIT.md` in the repo.
- Jurors score by hand.

### Category & prizes we target
- **Main category: decide at submission.** Two candidates:
  - **Cross-VM** — only ~8 competitors, prize amount "to be announced" (ask at Workshop 4 / Discord). Teams 1–4.
  - **Post-Quantum dApp** — ~45 competitors, 1st $1,500 / 2nd $750 / 3rd $500. Teams 1–3.
  - Argus legitimately fits both (native multisig + cross-VM control of EVM contracts). Build for both.
- **Special awards (stack on top of category):**
  - **Best AI-Native Build ($500):** tick AI-native on the form + `AI_USAGE.md` in repo. Jury picks "strongest documented use of AI during development". → Keep a real, detailed AI usage log (see §11).
  - **Quantum Campus ($500):** every member a verified student. Maverick qualifies.
  - **Regional — Middle East & Africa ($200):** country Nigeria. Only if no other prize won.
  - **Top-Quality ($250 ×7):** no other prize, ≥70/100, passes every check.
  - **People's Choice ($500/$300/$200):** community vote on QoreX mainnet 6–15 Dec. Build in public on X with **#BuildBeforeQDay**.
  - (Q-Day Survivor deadline passed — ignore.)

---

## 3. Competitive landscape (why Argus is unique)

As of 26 Nov there were **198 projects** in the gallery (https://build.qorechain.io/projects).
Rough counts: AI Agents ~40, Encrypted Apps ~37, PQ dApp ~45, Quantum Pass ~45, Protocol Builders ~14, Cross-VM ~8.

**Saturated — avoid:** "AI agent with on-chain spending limits" (~15 clones: leash, leashed, leash-2,
leashguard, invoice-leash, qorebills, qoreguard, billpay-guard, sentinel, steward…). The top one,
`invoice-leash`, has 152 Foundry tests, Halmos proofs, and a 2,000-attack fuzz campaign — this is the
quality bar for proof/evidence we must match in our own way.

**Already taken:** `sealed-disclosure` (encrypted bug reports).

**Closest projects to Argus (code was read on 26 Nov):**
| Project | What it has | Why it is NOT Argus |
|---|---|---|
| Verac | 2-of-3 PQ approval | Solidity vault inside an AI-agent product; guards only its own vault; demo keys on one computer |
| Qorebit | multisig on a hardware wallet | Uses the old **group module**; its own README says the device shows "MULTISIG" but **not the details — check the website**. That is blind signing (the Bybit flaw). |
| Conclave | DAO treasury, PQ votes | Solidity contract (pqcVerify precompile), no anti-tamper verification |
| Deedlock / The Record / Veylith | 2-party approvals | escrow / documents / software releases only |
| Bulkhead | 4-word codes from a hash | used for *device pairing*, not transaction approval |

**Nobody (code search of the 10 closest repos) uses `MsgRegisterPQCMultisig`, `PQCMultisigSignature`,
the multisig sign-bytes domain, or `TextualSignDoc`.** No gallery project mentions multisig, shared wallet,
co-sign, blind signing or clear signing.

Use these contrasts in README/video (politely, factually): e.g. *"Hardware wallets that say 'check the website'
are how Bybit lost $1.5B."*

---

## 4. The real-world problem (cite these in README)

The three biggest multisig thefts share one root cause: **what signers saw was not what they signed.**

- **Bybit, 21 Feb 2025, ~$1.5B (largest crypto hack ever).** Lazarus compromised a Safe{Wallet} developer
  machine and injected JS that targeted only Bybit's signers. The Safe UI looked correct; the payload sent to
  the Ledger was altered; signers blind-signed a `delegatecall` that replaced the Safe's implementation with a
  malicious contract. Sources: CertiK, NCC Group, Sygnia/Bybit interim report, The Block.
- **WazirX, 18 Jul 2024, ~$230M.** Safe multisig (via Liminal). "A mismatch between the information displayed on
  Liminal's interface and what was actually signed"; payload replaced to transfer wallet control. Sources: WazirX,
  The Hacker News, CoinDesk, Decrypt.
- **Radiant Capital, 16 Oct 2024, ~$50M.** 3-of-11 Safe multisig. Malware on three developers' **computers** showed
  legitimate data in the Safe UI while malicious transactions went to the hardware wallets; Ledgers don't parse
  Safe txs, so they blind-signed a `transferOwnership()` of the lending pools. Sources: Radiant post-mortem, Halborn.

Industry fixes today (safe-tx-hashes-util by pcaversaccio / Cyfrin, OpenZeppelin Safe Utils, ERC-7730 clear
signing) are opt-in and make humans compare 64-char hashes. Trail of Bits: cross-checking signatures across
devices is "unrealistic for mainstream adoption."

**Quantum angle:** every Safe signer key on Ethereum is ECDSA. Ethereum's own PQ roadmap targets ~2029.
QoreChain has native k-of-n ML-DSA-87 multisig **today**.

---

## 5. QoreChain technical facts you need

### Network
- Testnet chain id: **`qorechain-diana`**. EVM chain id **9800**. Bech32 prefix `qor`. Denom `uqor` (6 decimals, display QOR).
- Public testnet endpoints (from `@qorechain/sdk` `PUBLIC_ENDPOINTS.testnet`):
  - REST `https://api-testnet.qore.host`
  - RPC `https://rpc-testnet.qore.host`
  - EVM RPC `https://evm-testnet.qore.host`, EVM WS `wss://evm-ws-testnet.qore.host`
- Faucet: https://dashboard.qorechain.io/faucet · test tokens fUSD/fETH/fBTC: https://docs.qorechain.io/dashboard/faucet
- Explorer: https://explore.qore.network · QoreX wallet: https://qorechain.io/qorex
- **Testnet only. Test QOR has no value. Never touch mainnet keys or funds.**

### Feature switches (confirmed live on diana, height ~10,808,174, 26 Nov)
`GET {REST}/qorechain/pqc/v1/protocol_features` returned, among others, all `enabled: true`:
`pqc-multisig`, `pqc-possession-flag`, `pqc-kem-registry`, `crossvm-address-shapes`, `crossvm-panic-contained`,
`crossvm-on-behalf-evm-window`, `multisig-signature-bound`, `pqc-verify-gas-calibrated`.
Re-check at start (`fetchProtocolFeatures` in `@qorechain/sdk`).

### Kits (put the ones we use in package.json so they're auto-verified)
- `@qorechain/sdk` (TS, 0.14.x) — client, hybrid signing, codegen protobufs (incl. `qorechain/pqc/v1/multisig`, `textual`)
- `@qorechain/pqc` (0.2.x) — ML-DSA-87, ML-KEM-1024, SHAKE-256, hybrid sign-bytes helpers
- `@qorechain/qoreseal` — ML-KEM-1024 encryption to `qor1…` addresses (on-chain KEM key registry)
- `@qorechain/qoresign` — hybrid key derivation, signing, Sign In With QoreChain
- `@qorechain/evm` — EVM helpers
- `@qorechain/mcp` + `@qorechain/qore-cli` — read-only chain access (use in the verify script / docs)
- `@qorechain/qorescan` — crypto inventory + CycloneDX CBOM (run on our contracts, commit the CBOM)
- `create-qorechain-dapp` — scaffold (jurors check by hand; mention in README)
- QoreX integrations (`@qorechain/qorex-types`, rainbowkit/cosmos-kit) if we connect QoreX
- SDK repo: https://github.com/qorechain/qorechain-sdk · Core repo: https://github.com/qorechain/qorechain-core
- Workshop examples: https://github.com/qorechain/build-before-qday (pq-agent, qoreseal, cross-vm, mcp)

### EVM precompiles
- `pqcVerify` **0x0A01**, `pqcKeyStatus` **0x0A02**, cross-VM bridge **0x0901** (VERIFY in `docs/EVM_PRECOMPILES.md` of core repo).

---

## 6. The native PQ multisig — exact protocol (GROUND TRUTH = core repo)

**Clone `qorechain-core` and read these files first. They are the source of truth, not this summary:**
- `x/pqc/types/multisig.go` — sign bytes, bitmap, member proof bytes
- `x/pqc/client/cli/multisig.go` — the full CLI workflow (our UI reproduces it)
- `x/pqc/types/features_v327_multisig.go` — feature semantics
- `proto/qorechain/pqc/v1/multisig.proto` — messages
- `x/pqc/client/cli/hybrid_sign_textual_test.go`, `x/pqc/types/*multisig*_test.go` — test vectors
- `docs/CROSSVM.md`, `docs/PQC_INTEGRATION.md`, `docs/ALGORITHM_AGILITY.md`, `CHANGELOG.md` (3.2.7, 3.2.8)

### Model
- The multisig account **is** a classical Cosmos multisig (`LegacyAminoPubKey`, threshold k of n secp256k1 keys).
- Its **post-quantum member set** is registered with `MsgRegisterPQCMultisig`: threshold k, and for each classical
  member *in the classical multisig's member order*, that member's **own single-signer ML-DSA-87 key that is
  registered to the member's own account**, plus a proof of possession per member. `algorithm_id` ML-DSA-87 = **1**.
- After registration, **every** tx from the multisig needs ≥k ML-DSA-87 member signatures (in extension option
  `/qorechain.pqc.v1.PQCMultisigSignature`) **and** the classical k-of-n multisig signature.
- An account holding a member set cannot register a single-signer key, and vice versa.

### One-time setup (mirrors CLI comments in `multisig.go`)
1. Each member: register own PQC key (`MsgRegisterPQCKeyV2` with proof of possession) on their own account.
2. Create the classical k-of-n multisig pubkey (order matters; Cosmos sorts by address unless `--nosort`).
3. Fund the multisig address from the faucet.
4. Member proofs: if a member's key was registered without a proof, produce a member proof.
   Member-possession sign bytes:
   `"qorechain-pqc-multisig-pop-v1|" ‖ chainID ‖ "|" ‖ BE32(algorithmID) ‖ "|" ‖ account(multisig bech32 string) ‖ "|" ‖ pubkey`
5. Build `MsgRegisterPQCMultisig` (sender = the multisig). It carries **no** PQC extension, so it is signed with the
   usual classical multisig flow (amino-json works here). It's the bootstrap; chain admits it on classical sigs alone.

### Every later transaction
```
PQ members sign (independently, any order, offline):
  MultisigSignBytes =
    "qorechain-pqc-multisig-v1" ‖ BE64(len(chainID)) ‖ chainID ‖
    BE64(account_number) ‖ BE64(sequence) ‖
    BE32(len(address)) ‖ address(raw 20 bytes) ‖
    BE32(len(B0)) ‖ B0 ‖ BE32(len(A0)) ‖ A0

  B0 = TxBody protobuf-marshalled with the hybrid ext (/qorechain.pqc.v1.PQCHybridSignature — VERIFY type URL)
       and the multisig ext (/qorechain.pqc.v1.PQCMultisigSignature) removed; all other fields/extensions kept in order.
  A0 = AuthInfo protobuf-marshalled with signer_infos removed (fee, gas, payer, granter, tip kept).

Combine: PQCMultisigSignature { algorithm_id: 1, bitmap, signatures[] }
  bitmap: ceil(n/8) bytes; member i → byte i/8, bit i%8 (least significant first); no bit ≥ n set.
  signatures: one per set bit, ascending member order.
  → put it into TxBody.extension_options.

Classical members then sign SIGN_MODE_DIRECT (NOT amino-json — amino refuses txs with extension options):
  - the classical signer set is agreed FIRST (CLI flag --signers 0,1) because DIRECT signs the final AuthInfo,
    which names the multisig mode info + bitarray of who signs.
  - each classical member signs the SignDoc(bodyBytes incl. extension, authInfoBytes, chainId, accountNumber).
Assemble: MultiSignature in TxRaw.signatures with ModeInfo.Multi{ bitarray, per-member Single{DIRECT} }. Broadcast.
```
Signatures bind chain, account, sequence → no replay after the next tx, on another chain, or for another account.

**This must be reimplemented in TypeScript (browser + Node).** `@qorechain/sdk` has only generated protobuf code
for multisig/textual — **no high-level helper exists**. That gap is part of our contribution (see §8.5).
CosmJS does not do DIRECT-mode multisig out of the box; build `ModeInfo.Multi`, `CompactBitArray`, `MultiSignature`
with the codegen types.

**Correctness oracle (do this, it is how we prove PQ correctness):**
- Build the `qorechaind` CLI from core (`go build -tags full ./cmd/qorechaind` — VERIFY the build tag/target) or use
  the Go types directly in a tiny Go test harness, and **compare our TS outputs byte-for-byte** (sign bytes, B0, A0,
  bitmap, assembled tx) against the Go implementation for the same unsigned tx. Commit these as test vectors.
- If the Go build is too heavy, write a minimal Go program importing `x/pqc/types` to print vectors.

### Cross-VM: the multisig owns EVM contracts
- `MsgCrossVMCall` (sync by default) from the multisig into the EVM runs **as the sender's EVM identity**:
  the EVM `msg.sender` = the multisig's 20-byte address as `0x…`. A call the account signs itself at top level
  executes normally (the EVM-window rule applies to *on-behalf/authz* calls). VERIFY on testnet.
- So: deploy EVM contracts whose `owner` / proxy admin is the multisig's EVM address. Only k-of-n ML-DSA-87 can
  administer them. This is the Bybit/Radiant setup, made quantum-safe and tamper-checked.
- Watch the rules in `docs/CROSSVM.md` (address shapes, failed calls charged, no native QOR back to 32-byte callers —
  our sender is 20-byte, fine).
- **Authz warning from docs:** a generic authz grant of `MsgCrossVMCall` is full control of the granter's identity on
  CosmWasm/SVM lanes. Argus's risk engine must flag any authz grant as CRITICAL.

### SIGN_MODE_TEXTUAL / chain-side decoding (second opinion)
- `POST {REST}/qorechain/pqc/v1/textual_sign_doc` returns ADR-050 screens + exact sign bytes for one signer.
  Designed so "a node that lies can only make the device show the user what it then signs."
- It may not accept a multisig signer directly. **Spike on Day 1**: try it; if it refuses for multisig, request the
  screens for the same body with a synthetic single-signer AuthInfo (screens for the messages are what we need), or
  fall back to `POST {REST}/cosmos/tx/v1beta1/decode` (the node's own decoder → JSON).
- Purpose: **two independent decoders** — Argus's on-device decoder AND the chain's — must agree. An attacker must
  compromise both our app build and a QoreChain node.

---

## 7. Threat model (write `docs/THREAT_MODEL.md` from this)

| Attacker | Example | Argus defence |
|---|---|---|
| Compromised website / frontend / relay | Bybit (Safe{Wallet} JS injected) | Signer phones never trust the proposer UI; they decode the raw bytes locally + chain decoder; 4-word fingerprints compared out-of-band |
| Malware on signers' computers | Radiant (3 dev laptops) | **The PQ key lives on the phone**; laptop is only a dashboard. Attacker must own ≥k phones *and* fool their decoding |
| Single insider / single stolen device | — | k-of-n threshold enforced by the chain |
| Quantum adversary with every classical key | "Q-Day" | chain requires ≥k ML-DSA-87 sigs; classical-only tx refused |
| Replay | reuse old approvals | sign bytes bind chain id + account number + sequence |
| Malicious member-set change | swap a signer | `MsgRegisterPQCMultisig` changes flagged CRITICAL; needs threshold |
| Dangerous EVM admin calls | `transferOwnership`, `upgradeTo`, `delegatecall`-style | risk engine flags CRITICAL with plain-English explanation |
| Compromised Argus app build itself | supply chain | installable PWA with pinned version + published build hash; chain-side decoder as independent check; documented as residual risk |

Be honest in docs about residual risks (e.g. if all k phones run a malicious Argus build *and* a lying node).

---

## 8. What to build — features in priority order

### 8.1 MUST — Core multisig engine (TypeScript library `packages/argus-core`)
- Create classical k-of-n multisig pubkey + address (+ EVM `0x` form).
- Register member PQC keys (V2 + proof of possession) — reuse SDK.
- Member proof bytes; build/sign/broadcast `MsgRegisterPQCMultisig` (bootstrap flow).
- For any tx: build unsigned tx (bank send, `MsgCrossVMCall`, etc.), compute B0/A0/MultisigSignBytes, ML-DSA-87
  member signing, combine bitmap+signatures, classical DIRECT multisig signing with agreed signer set, assemble, broadcast.
- Simulate before broadcast; clear errors.
- **Test vectors vs Go implementation (§6). This is non-negotiable.**
- **Day-1 gate:** one real 2-of-3 PQ multisig bank send succeeds on diana, from a script. Record the tx hash.

### 8.2 MUST — Phone signer ("Eye") — PWA
- Mobile-first installable PWA. Each member's **ML-DSA-87 key + secp256k1 key live on their phone** (IndexedDB,
  encrypted with a passphrase via WebCrypto AES-GCM + PBKDF2/Argon2). Export/backup flow.
- Flow: open proposal (scan QR from dashboard containing proposal id + expected hash, or open link) → fetch raw
  unsigned tx bytes → **decode locally** into plain English → fetch chain-side decode/textual and compare →
  run risk engine → show **4-word fingerprint** of `SHA-256(MultisigSignBytes)` (BIP-39 English wordlist,
  11 bits per word, 44 bits; show a short hex too) → user confirms → sign → upload signature.
- Never sign if: local decode ≠ chain decode, bytes don't hash to the QR's expected hash, or CRITICAL risk not
  explicitly acknowledged by typing a confirmation phrase.
- ML-DSA-87 signatures are ~4.6 KB — too big for one static QR. Upload signatures over HTTPS to the relay (they are
  public data). If you add a QR return path, use animated multi-part QR (e.g. BC-UR). Default: HTTPS.

### 8.3 MUST — Dashboard (desktop web)
- Create a treasury (invite members by `qor1` address; they register keys on their phones).
- Treasury overview: balances (QOR + fUSD/fETH/fBTC), members, threshold, PQ status of each member key, owned EVM
  contracts.
- Propose: send QOR / tokens, call an owned EVM contract (ABI-aware form), change members (re-register set).
- Proposal page: decoded intent, risk flags, collected signatures (PQ + classical), fingerprint words, status, broadcast.
- Activity log with explorer links.
- Sign In With QoreChain (QoreSign) for identifying members.

### 8.4 MUST — Hack Replay + Safe X-Ray (our headline)
- An X-Ray page: paste any Ethereum Safe `execTransaction` (to, value, data, operation, …) or a tx hash fixture →
  decode → risk engine → plain-English verdict.
- **Fixtures of the real attacks: Bybit, Radiant, WazirX.** For each: the on-chain transaction(s), what the UI
  showed (from post-mortems), what was actually signed, and Argus's verdict.
- **VERIFY every hash and field from Etherscan + official post-mortems before committing. Never invent data.**
  Store raw calldata in `fixtures/hacks/*.json` with source URLs. Candidate (VERIFY): Bybit malicious tx
  `0x46deef0f52e3a983b67abf4714448a41dd7ffd6d32d32da69d62081c68ad7882`, Safe `0x1db92e2EeBC8E0c075a02BeA49a2935BcD2dFCF4`.
  Find Radiant and WazirX txs from their post-mortems/Etherscan. If the sandbox can't reach Etherscan, ask Maverick
  to export the data from the browser.
- Risk engine rules (shared with QoreChain txs): Safe `operation == 1` (DELEGATECALL) → CRITICAL; selectors for
  `transferOwnership`, `upgradeTo`, `upgradeToAndCall`, `changeMasterCopy`, `addOwnerWithThreshold`,
  `removeOwner`, `changeThreshold`, `setFallbackHandler`, `enableModule`, `setGuard`, unlimited `approve` →
  CRITICAL/HIGH; unknown contract / unverified ABI → HIGH; recipient not in treasury address book → MEDIUM.
  QoreChain-side: member-set change, authz grants, `MsgCrossVMCall` to non-allowlisted contract, EVM-window/
  delegation messages → CRITICAL/HIGH.
- Deterministic rules decide. If an AI explanation is added, it is **advisory only** and never overrides the rules.
- Headline claim only if true: "Argus flags all N real attack payloads." Report exact results.

### 8.5 SHOULD — Sealed proposals (QoreSeal)
- Proposal payloads encrypted to each member's on-chain ML-KEM-1024 key (multi-recipient envelope, QoreSeal).
  Members register KEM keys (`MsgRegisterKEMKey`) during onboarding. Relay sees only ciphertext + public signatures.
- Base on `build-before-qday/workshop-3/01-qoreseal`.

### 8.6 SHOULD — Publish the library
- Publish `packages/argus-core` (rename e.g. `@argus-qore/multisig` or similar, VERIFY npm name availability) with
  README, examples, test vectors. Offer an issue/PR to `qorechain/qorechain-sdk` adding a multisig helper.
  Only after core is solid. Low risk; skip PR if time runs out.

### 8.7 MUST — Proof pack (do not cut)
- `npm run verify` — read-only checks against live diana (like invoice-leash): member keys registered, member set
  registered, threshold, recorded tx hashes exist and carry PQ multisig extensions, EVM contract owner == multisig,
  classical-only attempt was refused, etc. Print PASS/FAIL table.
- Attack lab scripts (each produces a real testnet result or a clearly labelled local one):
  1. **Tampered proposal** (compromised dashboard swaps recipient/calldata) → phone decode mismatch / fingerprint
     mismatch → no signature.
  2. **Q-Day**: attacker holds all classical keys, submits tx without PQ multisig sigs → chain refuses (record error).
  3. **Below threshold**: only 1 of 2 PQ sigs → refused.
  4. **Replay**: old signatures after sequence bump → refused.
  5. **Member swap** attempt → flagged CRITICAL; refused without threshold.
  6. **Hack Replay** fixtures → all flagged.
- Tests: vitest for TS (unit + vectors), Foundry for contracts (with invariants), optional fuzzing of the decoder.
- `docs/AUDIT.md`: Slither on contracts, QoreScan CBOM output, self-review checklist, known limitations.
  (Workshop 2 mentions a "two-stage QCAI audit" — VERIFY what that is in `build-before-qday/workshop-2/01-qday-vault`
  and use it if available.)
- `JUDGES.md`: a 5-minute route for jurors (what to click, what to run, what to look for, tx hashes).

### 8.8 COULD (only if ahead of schedule)
- Optional EVM timelock owned by the multisig for upgrades.
- AI "explain this transaction" (advisory, untrusted).
- Algorithm-agility notes: how a treasury migrates if ML-DSA-87 is deprecated (`MsgDeprecateAlgorithm`, `MsgMigratePQCKey`).

---

## 9. Suggested architecture & repo layout

```
argus/
  LICENSE                      (MIT or Apache-2.0)
  README.md                    (problem, demo GIF, how it works, kits/credits, addresses, links)
  JUDGES.md  AI_USAGE.md
  docs/  THREAT_MODEL.md  AUDIT.md  ARCHITECTURE.md  PROTOCOL.md (multisig bytes, with diagrams)
  packages/
    argus-core/                (TS: multisig bytes, signing, assembly, decoding, risk engine, fingerprint words)
  apps/
    dashboard/                 (React/Vite desktop web)
    eye/                       (React/Vite mobile PWA signer)
    relay/                     (tiny API: store proposals + public signatures; Cloudflare Worker/Pages or similar)
  contracts/                   (Foundry: owned demo contracts — e.g. a token treasury + Ownable/upgradeable vault)
  scripts/                     (spike, setup, attack lab, verify)
  fixtures/hacks/              (Bybit, Radiant, WazirX raw data + source URLs)
  test-vectors/                (Go-generated vs TS)
```
- Choose stack pragmatically: TypeScript everywhere, Vite + React, Foundry for Solidity.
- Hosting must be live and free for judges (Vercel / Cloudflare Pages / GitHub Pages + a Worker for the relay).
- Relay stores only public data or QoreSeal ciphertext. No private keys ever leave the phone.
- Provide a **judge demo treasury** where a juror can be added as a signer, or a sandbox mode with pre-funded demo
  members, so jurors can try the tamper check themselves.

---

## 10. Day-by-day plan (UTC) and gates

| Day | Goal | Gate (must be true to move on) |
|---|---|---|
| **27 Nov** | Setup + **core spike**: 3 members, keys registered, classical 2-of-3 multisig, member set registered, one PQ-multisig bank send on diana. Clone core, generate Go test vectors. Attend Workshop 4 16:30 UTC (ask Cross-VM prize). | Real tx hash of a successful PQ multisig send. If `pqc-multisig` flow is impossible, STOP and report to Maverick with options. |
| **28 Nov** | Contracts (Foundry) owned by multisig EVM address; `MsgCrossVMCall` admin call from multisig succeeds; textual/decode spike; argus-core cleaned + vitest + vectors. | Multisig-owned contract call tx hash. |
| **29 Nov** | Dashboard + Eye PWA end-to-end (propose → phone decode → fingerprint → sign → combine → broadcast). Relay deployed. | Full flow works from two different devices. |
| **30 Nov** | Hack Replay + X-Ray + risk engine; attack lab scripts; QoreSeal sealed proposals (if on track). | All attack demos produce recorded results. |
| **1 Dec** | Proof pack: `npm run verify`, tests, AUDIT.md, THREAT_MODEL.md, JUDGES.md, README, CBOM, library publish. Record video. | Fresh clone → README steps work. |
| **2 Dec** | Buffer, polish, featured image, project page (all addresses listed, kits, AI-native ticked, region NG, campus), submit **well before 23:59 UTC**. | Submitted; "Check again" shows kits/features verified. |

Every day: commit often with clear messages (the fest feed shows commits), and give Maverick a 2-line X post for
#BuildBeforeQDay.

---

## 11. AI_USAGE.md (for Best AI-Native Build — keep it real)
Maintain a running log as you work: what Claude Code did (research, reading core Go code, generating TS from spec,
writing tests, cross-checking vectors, threat modelling), prompts/approaches that worked, where AI was wrong and how
it was caught (e.g. vectors failing), and what the human decided. Honest and specific beats impressive-sounding.

---

## 12. Video (≤ 3:00) outline
1. 0:00–0:20 — "$1.8B stolen because signers couldn't see what they signed." Bybit/Radiant/WazirX one-liners.
2. 0:20–0:50 — Argus in one sentence; create treasury; phones as Eyes; 4 words.
3. 0:50–1:30 — Live: propose → phones decode → words match → 2-of-3 ML-DSA-87 → broadcast → explorer.
4. 1:30–2:05 — Attack: tamper the dashboard → words don't match, Eye refuses. Q-Day attack: all classical keys → chain refuses.
5. 2:05–2:35 — Hack Replay: real Bybit payload → 🚨 CRITICAL in plain English.
6. 2:35–3:00 — Multisig owns EVM contracts (cross-VM); kits used; `npm run verify` all PASS; links.

---

## 13. Rules for you (Claude Code)
1. **Testnet only.** Never request, store, or print mainnet keys. Never commit secrets (`.env`, mnemonics). Add `.gitignore` early.
2. **Never fabricate.** No invented tx hashes, test results, hack data, or "verified" claims. If unverified, say so.
3. **Verify against sources** marked VERIFY (core repo code, on-chain data, Etherscan, post-mortems).
4. **Build in the order of §8 and pass each gate in §10.** If a gate fails, stop and explain options in plain words.
5. **Tests are part of the feature**, not an afterthought. Byte-for-byte vectors vs Go for all multisig bytes.
6. Keep every QoreChain kit we actually use as a real dependency (auto-verification), and credit all of them + every
   OSS library in README.
7. Record every testnet address and tx hash we use in `docs/ADDRESSES.md` (needed for the project page).
8. Ask Maverick before irreversible or external actions (publishing to npm, opening PRs to qorechain repos, posting).
9. Keep explanations to Maverick short and plain.
10. The sandbox you run in may block some websites; if a network call is refused, tell Maverick and ask him to fetch
    the data in his browser rather than working around it.

---

## 14. Open questions to resolve early
- Cross-VM prize amount (ask at Workshop 4 / Discord) → decides category.
- Does `MsgCrossVMCall` from a multisig need any EVM window? (Expected: no for top-level self-signed; VERIFY on testnet.)
- Does `textual_sign_doc` accept multisig signers? (Day-1 spike; fallback to `/cosmos/tx/v1beta1/decode`.)
- Maverick's OS, Node version, and whether he can test on 2–3 phones (or phone + emulator/second browser).
- Has Maverick finished registration (GitHub + X + QoreX)? Project page created? Which addresses to list?

---

## 15. Useful links
- Fest: https://build.qorechain.io · /rules · /prizes · /faq · /kits · /projects · /feed · /start
- Docs: https://docs.qorechain.io · fest tutorials: https://docs.qorechain.io/build-before-qday
- SDK quickstart: https://docs.qorechain.io/sdk/quickstart/ · MCP: https://docs.qorechain.io/developer-tools/mcp
- GitHub: https://github.com/qorechain (qorechain-core, qorechain-sdk, build-before-qday, qorechain-custody-kit)
- Discord: https://discord.gg/qorechain · X: https://x.com/QoreChain
- Bybit analyses: CertiK, NCC Group ("In-Depth Technical Analysis of the Bybit Hack"), The Block
- Radiant post-mortem: https://medium.com/@RadiantCapital/radiant-post-mortem-fecd6cd38081 · Halborn explainer
- WazirX: The Hacker News, CoinDesk, Decrypt coverage
- Safe hash tools: https://github.com/pcaversaccio/safe-tx-hashes-util · https://safeutils.openzeppelin.com
- Trail of Bits on EIP-7730: https://blog.trailofbits.com/2025/08/27/implement-eip-7730-today/
