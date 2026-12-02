# Audit

What we checked, with which tools, and what is still open. Every result below can be reproduced from this
repo. The raw outputs are in [`docs/audit/`](audit/). Testnet only.

Last run: 29 Nov 2026. Section 9 added 30 Nov 2026.

## Summary

| Check | Tool | Result |
|---|---|---|
| Everything Argus claims, against the live chain | `npm run verify` (uses `@qorechain/qore-cli`) | **38 of 38 PASS** |
| Contract static analysis | Slither 0.11.6, 102 detectors | **0 findings** on ArgusVault |
| Contract tests | Foundry: 19 unit tests (3 fuzzed, 1,000 runs each) + 1 suite of 6 invariants (16,384 random calls) | **20 of 20 pass** |
| Core library tests | vitest: multisig bytes, Go vectors, decoder, chain text check, X-Ray, trusted lists, sealing, Intent Lock, Judge Mode bot rules and tampers, one key one signer, tamper alarms, the proof check on a real transaction | **180 of 180 pass** (20 from the second review, section 8; 7 from section 9; 10 for new-treasury setups; 11 for the alarm and proof page) |
| Relay tests | vitest: sealed-proposal rules and signed uploads, Judge Mode guards and rate limits, tamper alarms, with a fake chain and real keys | **33 of 33 pass** (5 from the second review; 6 for tamper alarms) |
| The live apps are the code in this repo | `scripts/release.mts check`: ML-DSA-87 release signature, reproducible rebuild, live files | see README, Signed releases |
| Multisig bytes match QoreChain's own Go code | 19 vectors from `qorechain-core` `x/pqc/types` | **byte for byte** |
| Cryptography inventory | QoreScan 0.1.0, CycloneDX 1.6 CBOM | [`cbom.cdx.json`](audit/cbom.cdx.json), 42 entries |
| Dependency advisories | `pnpm audit --prod` | 3, none in shipped code (see below) |
| Second review, scored with 3 hidden bugs | 4 fresh AI agents (Opus and Sonnet), each with one area | **3 of 3 hidden bugs found**, 12 real findings, 11 fixed (section 8) |
| QCAI AI audit (QoreChain dashboard) | as in Workshop 2 | **92/100, 2 findings, both explained** (section 7) |
| How the chain's PQC multisig is meant to work | 5 questions answered by the QoreChain team on Discord (30 Nov) | **5 of 5 match Argus**, 1 small gap found and fixed (section 9) |

## 1. `npm run verify`: the live chain

[`scripts/verify.mts`](../scripts/verify.mts). Read-only, needs no keys. It checks:

- the chain is `qorechain-diana`, with `pqc-multisig`, `pqc-possession-flag`, `pqc-kem-registry` and
  `multisig-signature-bound` on;
- all 3 members have an ML-DSA-87 key with proof of possession;
- the treasury's post-quantum member set is 2 of 3, ML-DSA-87, version 1 (unchanged by the swap attacks);
- the treasury's classical key is a 2-of-3 multisig that hashes to its address;
- **every treasury transaction (6) carries one `PQCMultisigSignature`, and each ML-DSA-87 signature in it
  verifies.** The script rebuilds the sign bytes from the raw transaction on chain, the way the chain does, and
  checks each signature against the member keys the chain holds. It does not take our word or the explorer's;
- the 7 setup transactions (key registrations, member set, encryption keys) succeeded;
- the 4 refused attacks are in no block;
- ArgusVault's `owner()` is the treasury;
- all 3 members' QoreSeal cards match their keys on chain;
- the X-Ray still stops 4 of 4 real hacks and gives DO NOT SIGN on 0 of 51 real normal Safe transactions (the 6 owner and threshold changes get REVIEW).

## 2. Contract: ArgusVault

[`contracts/src/ArgusVault.sol`](../contracts/src/ArgusVault.sol), 59 lines. OpenZeppelin `Ownable2Step` and
`SafeERC20` (v5.4.0). Owner: the treasury, `0x81e24fd4…7128` since the 28 Nov recovery (before: `0x7c9b9bfd…98cc`).

**Slither.** [`audit/slither.txt`](audit/slither.txt). 0 high, 0 medium, 0 low, 0 informational, 0 optimisation.
OpenZeppelin files are left out of the findings (`--filter-paths`). How it was run: on Windows, Slither's
Foundry mode could not read the build cleanly (it printed "Failed to resolve name" errors and then 0 findings,
which proves nothing). So we ran it on the source with solc 0.8.28 directly. That run compiled cleanly.

**Foundry.** [`audit/foundry-tests.txt`](audit/foundry-tests.txt). The invariants, held over 16,384 random
calls from the owner and from strangers:
- the owner is always the treasury, and no transfer is pending;
- strangers never succeed at anything;
- tokens only leave through `release`, and every release obeys pause and limit;
- no tokens are created.

**By design, not by the tools:**
- Only a k-of-n ML-DSA-87 approved `MsgCrossVMCall` from the treasury reaches `onlyOwner`. The post-quantum
  check is done by the chain before the EVM runs, so the contract has no signature code to get wrong. QoreScan
  and Slither cannot see this; `npm run verify` checks it on real transactions.
- `Ownable2Step`: handing the vault to a new owner needs the new owner to accept. One bad
  `transferOwnership` (Radiant's attack) cannot move it in one step.

## 3. Cryptography inventory (CBOM)

```
npx qorescan scan --name argus --network testnet --address <treasury> --address <3 members> --address <deployer> \
  --solidity contracts/src --tls argus-relay.argus-qday.workers.dev:443 --tls rpc-testnet.qore.host:443 \
  --out docs/audit/cbom.cdx.json
```

QoreScan downloads its release binary and checks its SHA-256 before it runs. Output:
[`cbom.cdx.json`](audit/cbom.cdx.json), plus a draft crypto-agility statement made from it,
[`crypto-agility.md`](audit/crypto-agility.md).

What it found, and what it means for Argus:

| Algorithm | Where | Quantum-safe? |
|---|---|---|
| ML-DSA-87 | members' signing keys, the treasury's member set, the `pqcVerify` precompile | yes (NIST level 5) |
| ML-KEM-1024 | members' encryption keys for sealed proposals | yes (level 5) |
| secp256k1 ECDSA | members' classical keys (round 2), the EVM lane | no. The chain also needs the ML-DSA-87 signatures, so breaking these alone is not enough (attack 2, code 325) |
| Ed25519 | validator consensus keys | no. The chain's, not ours |
| TLS 1.3 with X25519MLKEM768 | the relay and the RPC node | hybrid key exchange; the certificates are classical (ECDSA, RSA) |

The treasury itself has no single post-quantum key, so QoreScan does not list it. Its post-quantum protection is
the 2-of-3 member set, which `npm run verify` checks.

## 4. Dependency advisories

`pnpm audit --prod`, 27 Nov 2026:

| Severity | Package | Path | Does it affect Argus? |
|---|---|---|---|
| high | `tmp` ≤ 0.2.5 | `solc` → `tmp` | No. `solc` only compiles the contract on a developer's machine (`npm run compile`). Nothing that ships uses it |
| low | `tmp` ≤ 0.2.3 | same | same |
| moderate | `@hono/node-server` < 2.1.3, `serveStatic` | relay, local dev server only | No. The live relay runs on Cloudflare Workers, not Node, and Argus never calls `serveStatic` |

## 5. Self-review checklist

| | Check | Where |
|---|---|---|
| ✅ | No private key or recovery phrase leaves a phone. The dashboard and relay hold none | `apps/eye/src/keys.ts`, `apps/relay/src/app.ts` |
| ✅ | The phone checks what it signs against the chain's own reading of the bytes, not the dashboard's text | `packages/argus-core/src/textual.ts`, attack 1 |
| ✅ | The 4 fingerprint words come from the exact bytes signed, so a swapped proposal shows other words | `fingerprint.ts`, attack 1 |
| ✅ | Round 2 only signs the approved body plus one multisig extension, all signatures verified | `checkFinalBody` in `proposal.ts` |
| ✅ | Classical keys alone cannot move funds or change members | attacks 2 and 5, refused on chain |
| ✅ | 1 of 2 post-quantum signatures is refused | attack 3, code 323 |
| ✅ | Old signatures cannot be replayed | attack 4, sequence check |
| ✅ | Member changes are flagged CRITICAL and need a typed phrase | `risk.ts`, `CRITICAL_PHRASE` |
| ✅ | The relay is not trusted: it checks signatures (plain) or can only stall (sealed), never forge | `docs/THREAT_MODEL.md` |
| ✅ | Sealing keys are checked against the chain before use; envelopes are bound to treasury, sequence and id | `seal.ts`, `seal.test.ts` |
| ✅ | Multisig bytes are checked byte for byte against QoreChain's Go code | `test-vectors/`, `go-vectors.test.ts` |
| ✅ | No secrets in git (whole history scanned before the first push) | `.gitignore` covers `secrets/`, `.env`, `*.key` |
| ✅ | The phone app's offline copy is one versioned set per build, never a wrong file | `apps/eye/sw-template.js` |
| ⚠️ | The phone app is a web page: a hacked host could serve a bad build to someone loading it fresh | known limit below |

## 6. Known limits

- **A bad app build fools every phone that runs it.** The chain check runs inside the app. Defence is outside
  the code: install the app, check the build, host it apart from the dashboard. See
  [THREAT_MODEL.md](THREAT_MODEL.md).
- **Sealed proposals can be stalled, by a member only.** Since 28 Nov, every signature upload must be signed
  with that member's ML-DSA-87 key, so outsiders are refused. A member (or a stolen member key) can still upload
  a bad signature and stall one. Nobody can forge an approval. Fix: make a new proposal.
- **Sealing hides the content, not the metadata.** The relay still sees the treasury, the transaction number,
  who signed and when.
- **The X-Ray judges bytes, not code.** It cannot tell whether a contract's code is safe. It stops every
  delegatecall into an unknown contract. In 51 real transactions, the one false alarm this caused (DeFi Saver)
  is now handled by a small built-in list with sources.
- **Classical keys are still there.** Round 2 uses secp256k1 because the chain needs a classical multisig
  signature too. A quantum attacker who breaks them still needs 2 of 3 ML-DSA-87 signatures.
- **Testnet only, one public node.** If the node is down, phones refuse to sign rather than sign blind.
- **The 4-word code does not cover who signs round 2.** The proposal id is the hash of the chain's own round-1
  sign bytes, and those leave out the round-2 signer list. A hacked relay can show different phones different
  round-2 lists under the same 4 words. That can stall a payment. It cannot get an unapproved payment signed: the
  body, memo, fee and messages are all inside the hash. Found in the second review (section 8); a test marks it as
  a known failure.
- **No human audit.** These are tools, our own review, and a second review by AI agents (section 8).

## 7. QCAI AI audit (QoreChain dashboard)

Run by Maverick on dashboard.qorechain.io, **AI Audit**, setting **Ethereum (EVM/Solidity)**, on
`contracts/src/ArgusVault.sol` as deployed. Report: [`audit/qcai-stage1-2026-11-27.pdf`](audit/qcai-stage1-2026-11-27.pdf).

**Score 92/100, risk MEDIUM, 2 findings.** Quantum readiness "not scored for this setting", as Workshop 2 says to
expect for Solidity: the ML-DSA-87 check happens on the chain, before the EVM runs (section 2).

| # | Severity | Finding | What we did |
|---|---|---|---|
| 1 | Medium | `setPerReleaseLimit` accepts 0 (report line 37) | **Explained, kept.** 0 means "no limit" on purpose, and the contract says so (`/// 0 = no limit`). Only the owner can set it, and the owner is the 2-of-3 ML-DSA-87 treasury, so a 0 needs 2 members to approve it on their phones. Tested: `testFuzz_ZeroLimitMeansNoLimit`, `testFuzz_LimitIsEnforced`. The Argus phone shows the new limit in plain words before anyone signs. |
| 2 | Low | Front-running of `release` (report line 50) | **Explained, kept.** Only the owner can call `release`, and the token, recipient and amount are fixed inside the signed treasury transaction. Seeing it in the mempool gives nobody a way to change it or get in first. Tested: `testFuzz_NonOwnerIsRefusedEverywhere`, `invariant_StrangersNeverSucceed`. A time delay (timelock) for large releases is on the roadmap. |

**Stage 2.** Workshop 2's flow is: fix, then audit again. We changed no contract code (both findings are explained,
not fixed), and the contract is deployed, so stage 2 is this same contract. ArgusVault was written after the main
design, so there is no buggy first draft to compare.

## 8. Second review: 4 AI reviewers, scored with hidden bugs (29 Nov 2026)

**This is not a human audit.** Four fresh AI agents reviewed the code. They saw only the repo and
[THREAT_MODEL.md](THREAT_MODEL.md), not how it was built. Two ran on Claude Opus and two on Claude Sonnet, so they
did not all share one model's blind spots. Their reports are in [`audit/review-2026-11-29/`](audit/review-2026-11-29/).

**How we scored them.** Before the review, we hid 3 real-looking bugs in their copy of the code, one per area,
and did not tell them. All 148 existing tests still passed with the bugs in. That told us our tests had 3 gaps.

| Hidden bug | Area | Found? |
|---|---|---|
| The intent sentence showed only the first coin of a payment | Intent Lock | **Yes** (2 reviewers) |
| The phone did not check the proposal's chain id | Signed bytes | **Yes** (2 reviewers) |
| The Judge Mode limit trusted the `X-Forwarded-For` header, which anyone can fake | Judge Mode | **Yes** |

**3 of 3 found.** That is why the rest of their results are worth taking seriously. It does not prove they found
everything.

**Rules.** A finding counted only with a test that fails. Then we ran every test on the real code (without the
hidden bugs). Only tests that still failed there counted as real. Their tests are now part of the repo
(`packages/argus-core/test/review/`, `apps/relay/test/review/`). Two were rewritten where they tested the hidden
bug itself, and the files say so.

**Real findings, all fixed except the last one:**

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | Medium | Reopening a proposal you signed in round 1 gave the round-2 signature even when the fresh review said "Do not sign". "Already signed" also took the relay's word. | Round 2 refuses unless the review passes. "Already signed" means a signature that verifies on this phone. |
| 2 | Medium | Any fee passed with no warning, and the fee is not in the intent sentence. | A fee above 1 QOR is CRITICAL (type the phrase). A fee in another token is HIGH. |
| 3 | Medium | A member-set change showed only 8 hex digits (32 bits) of each key, and not the algorithm. | 16 hex digits (64 bits) and the algorithm name are in the sentence. |
| 4 | Medium | The relay recorded any transaction of the treasury as a proposal's broadcast, and could overwrite a result. | The hash must be the proposal's own transaction (or, for sealed ones, use its sequence). A recorded result is never replaced by another hash. |
| 5 | Medium | Anyone could flood a treasury's proposal list and push real proposals out. | When the list is full, unsigned proposals go first. A proposal a member has signed is never pushed out. |
| 6 | Medium | A Judge Mode payment that timed out was not counted, so a retry could make the funder pay again. | The attempt is counted before paying. |
| 7 | Low-medium | "Tamper with this" had no limit, so it could fill the relay's storage. | 30 a day per judge, and one stored record per judge. |
| 8 | Low | `approve(x, 2^256 - 2)` was not flagged as unlimited. | Any amount of 2^128 or more is flagged. |
| 9 | Low | An EVM target that was not one 20-byte address was accepted. | It is refused (no sentence) and flagged CRITICAL. |
| 10 | Low | Invisible and right-to-left characters could reorder the sentence on screen. | They are shown as `\u{...}` in the sentence and in the proposer's words. |
| 11 | Low | The settings of a queued call (gas, max factor) were not in the sentence. | They are now. |
| 12 | Low | Not covered by the 4-word code: who signs round 2. | **Not fixed** (see section 6). It can stall a payment, not steal one. Changing the id would touch every app 3 days before the deadline. |
| 13 | Suggestion | A payment in a token other than QOR had no warning. | Now HIGH. |

**Concerns without a failing test** (listed in the reports, not fixed): the relay's `title` is not signed
(display only); the chain's PQC multisig check is in closed code, so some byte-level edge cases could not be
checked against it; one node is trusted for the member set.

**Mistake we made while setting this up.** The first attempt to make the reviewers' copy failed, and the hidden
bugs were briefly written into the real repo instead. They were undone from git at once. Nothing was committed or
deployed with them.

## 9. Checked against the QoreChain team's answers (30 Nov 2026)

Argus was built on what we learned by testing on `qorechain-diana` and reading the chain's Go code. On 29 Nov
Maverick asked the QoreChain team on Discord 5 questions about how the PQC multisig is *meant* to work. They
replied on 30 Nov. We checked each answer against the Argus code.

**This is not a code review.** The team answered questions about their chain. They did not read Argus's code.

| Question | Their answer | Argus | Match |
|---|---|---|---|
| What does each member sign? | `"qorechain-pqc-multisig-v1"`, then BE64 length + chain id, BE64 account number, BE64 sequence, BE32 length + address, BE32 length + B0, BE32 length + A0. B0 is the body without the hybrid and multisig extensions. A0 is the auth info without signer infos, so fee and gas are covered. Builder: `MultisigSignBytes` in `x/pqc/types/multisig.go`. | `multisigSignBytes`, `multisigBodyB0`, `multisigAuthInfoA0` in [`multisig.ts`](../packages/argus-core/src/multisig.ts) build exactly this, and the Go test vectors match. | Yes |
| Signer order | Bitmap: member i is byte i/8, mask `1 << (i % 8)`. Exactly ceil(n/8) bytes. Signatures in ascending member order. Each is checked against the member's *current* key. | `multisigBitmap` and `multisigSigners` do this and refuse a padded bitmap. Phones read the current keys from the chain at every review. | Yes |
| Registering the member set | Classical signatures alone, if every message is a registration. Members prove possession of unproven keys in that message. After that, every transaction needs threshold PQ signatures, **including replacing the set**. Classical keys alone can never change it. | The README table says the setup is classical only. Argus shows any member-set change as "Replace the member set" with the key hashes and algorithm. | Yes |
| Classical fallback | Off on testnet and mainnet (`allow_classical_fallback = false`). Only a governance vote could change it. | Argus never relies on fallback. | Yes |
| Memo limit | 256 (`max_memo_characters`), a governance parameter on both networks, no proposal to change it. | Argus caps the intent memo at 256 **bytes**. The Cosmos SDK counts the memo with Go's `len()`, which is bytes, so this is the same limit (and never looser). | Yes |

**One small gap found, and fixed.** The team said two members with the same post-quantum key can't both count.
Argus didn't check for that. If a treasury ever registered the same key twice, the phone could show 2 signatures
where the chain counts 1. The chain would then refuse the payment, so no money could move, but the phones would
have said it was ready.

Fix (30 Nov): one key, one signer.
- The phone refuses when two members who have signed (or this phone) share a key, and says so in plain words.
- Round 2 refuses a final body whose signatures come from fewer different keys than the threshold.
- 7 tests in [`shared-keys.test.ts`](../packages/argus-core/test/shared-keys.test.ts). The two that matter fail on
  the old code and pass on the new.
