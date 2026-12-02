# AI usage log

Argus is built by one person (Maverick) with Claude Code (Claude Opus 5.5) as a pair programmer.
This log records what the AI did, what the human decided, and where the AI was wrong.

## 26 Nov 2026: Day 1 setup

**What Claude Code did**
- Checked the testnet live: `GET /qorechain/pqc/v1/protocol_features` on diana (block ~10,812,600).
  All 8 features Argus needs report `enabled: true`, including `pqc-multisig`.
- Cloned `qorechain-core`, `qorechain-sdk` and `build-before-qday` and read the ground-truth Go code:
  `x/pqc/types/multisig.go` (sign bytes, bitmap, B0/A0) and `x/pqc/client/cli/multisig.go`
  (the 6-step CLI workflow Argus reproduces in TypeScript).
- Found that published `@qorechain/sdk` 0.14.0 on npm does **not** ship the multisig protobuf types
  (the repo's unreleased 0.15.0 does). Vendored the generated `multisig.ts` with credit, instead of
  hand-writing protobuf encoding.
- Found `derivePqcCanonical(address, mnemonic)` in the SDK, so each member's ML-DSA-87 key comes from
  the same recovery phrase as their classical key. One secret per member.
- Wrote `scripts/01-make-keys.ts` (3 testnet members, 2-of-3 treasury address) and
  `scripts/02-status.ts` (read-only balances / PQC key / member set check).

**Where the AI was wrong or hit problems**
- First key script run crashed: `@cosmjs/encoding` 0.39's `fromBech32` passes `limit = Infinity`, which
  `@scure/base` 2.x rejects. Fixed by passing an explicit limit (90).

- Wrote `scripts/03-fund-members.ts`: alice registers her own ML-DSA-87 key with the SDK's
  `ensurePqcRegistered` (proof of possession included), then funds bob, carol and the treasury in one
  hybrid-signed transaction. Both landed with code 0 and were checked on chain (hashes in docs/ADDRESSES.md).

- Wrote `packages/argus-core/src/multisig.ts`: the multisig sign bytes, B0/A0, the PQC bitmap, the
  extension, the DIRECT-mode classical multisig auth info and the assembly, each mirroring a named Go
  function. 13 vitest tests, several copied from the Go tests in `x/pqc/types/multisig_test.go`.
- Spotted from the Go source that the two bitmaps use **opposite bit orders**: the PQC member bitmap is
  least-significant-bit first, while Cosmos `CompactBitArray` is most-significant-bit first. Both have tests.
  On chain the same signers (0 and 2) show as `0x05` and `0xA0`.
- Registered the treasury's member set, then sent the first 2-of-3 ML-DSA-87 multisig payment. Both
  were accepted on the first try (code 0).
- Ran the Q-Day attack: all three classical keys, no PQ signatures. The chain refused it with code 325
  and charged no fee (balance checked).

## 26 Nov 2026 (late): Day 2, cross-VM

**What Claude Code did**
- Read `docs/CROSSVM.md` in qorechain-core. Found the rule that makes Argus work: a `MsgCrossVMCall` the
  account signs itself at top level runs in the EVM as that account's 20-byte address, with no EVM window.
- Wrote `contracts/src/ArgusVault.sol` (OpenZeppelin `Ownable2Step`, pause, per-release limit, ERC-20
  release). Compiled it with solc-js 0.8.28, the version the QoreChain workshops use.
- Deployed it from a throwaway deployer account with owner = the treasury, following the
  workshop-3 window flow: fund, register key, open EVM window (hybrid), deploy.
- The treasury called `setNote` on its vault via `MsgCrossVMCall`, approved by alice + carol with ML-DSA-87.
  On chain, `note` changed. A non-owner `eth_call` of the same function reverts.
- Chain-decode spike: `textual_sign_doc` refuses the multisig signer info as sent ("public_key is
  required"), but with a stand-in single-signer auth info it returns plain-English screens for the same body.
  `/cosmos/tx/v1beta1/decode` returns the messages as JSON. Either can be the phone's second decoder.

**Where the AI was wrong or hit problems**
- First `MsgCrossVMCall` failed in simulation (no fee): left `source_vm` empty because the proto comment
  says it is ignored. `ValidateBasic` in `x/crossvm/types/msgs.go` still requires a VM that differs from the
  target. Set it to `cosmwasm`, as the core CLI example does.
- Forgot `@cosmjs/stargate` as a direct dependency (pnpm is strict). Added it.

**Still owed**
- ~~Byte-for-byte test vectors against the Go code.~~ Done 27 Nov (see below). The chain accepting our bytes is strong evidence,
  but it is not the same as a committed vector test. Go is not installed yet.

**Human decisions**
- Work only inside the Argus folder.
- Go ahead with Day 1 setup.
- The faucet allows one address per 24 h, so Maverick funded only alice. Claude proposed passing QOR
  on from alice. Maverick approved.

## 27 Nov 2026: Go test vectors

**What Claude Code did**
- Freed disk space at Maverick's request (C: had 0.37 GB free): cleared the npm and pip download
  caches, old Temp files, crash dumps and a spare Foundry copy. Nothing personal was touched.
- Installed Go 1.27.4 from the official zip (no admin prompt needed).
- Wrote `test-vectors/go`, a small Go program that runs qorechain-core's own multisig functions
  (commit dbd55d1) on 5 transactions, 11 bitmaps, 9 bitmap decodes and 1 member proof.
  It writes `test-vectors/multisig.json`.
- Wrote `go-vectors.test.ts`: TypeScript rebuilds the same inputs, and all 19 checks match byte for byte
  on the first run. Changing one byte in the file makes the test fail, so it really checks.
- Added `multisigMemberPossessionSignBytes` to argus-core (mirrors the Go function, covered by a vector).

**Where the AI was wrong or hit problems**
- The test helper first crashed on Go's `null` for empty lists. Fixed in the test, not the library.

## 27 Nov 2026: Foundry tests for ArgusVault

**What Claude Code did**
- Set up Foundry in `contracts/` (forge-std v1.10.0 vendored in `contracts/lib`, OpenZeppelin from
  `node_modules`, same solc 0.8.28 / cancun / optimizer 200 as the deployed build).
- 19 unit and fuzz tests: owner is the treasury from block one, the deployer has no power, every admin
  function refuses any other caller (fuzzed), two-step ownership transfer, pause, zero address,
  per-release limit (fuzzed), a token that returns `false` (must revert), a token that returns nothing.
- 6 invariants over 16,384 random calls per run (treasury actions mixed with strangers trying
  everything): the owner stays the treasury, no stranger call ever succeeds, tokens only leave by
  releases, no release breaks pause or limit, and no tokens appear from nowhere.
- Checked the tests can fail: removing the pause check, or making the limit off by one, fails exactly the
  tests that should fail.
- Wrote down a real risk as a test: `renounceOwnership` (from OpenZeppelin) still exists. If 2 of 3
  members approve it, the vault is locked for good. The deployed vault keeps it, so the Argus risk
  engine must flag that call loudly.

**Where the AI was wrong or hit problems**
- Typed the treasury address with the wrong letter case. Solidity refuses addresses with a bad checksum.
- The first invariant run passed, but later seeds failed: the fuzzer used `address(0)` as a "stranger", and
  with no pending owner `acceptOwnership` lets `address(0)` in. No one can send from `address(0)`,
  so this was a hole in the test, not the vault. Excluded it and added a test that records the behaviour.

## 27 Nov 2026: Day 3 (part 1), core + relay

**What Claude Code did**
- argus-core gained the pieces both apps need, all browser-safe (type-checked with no Node types):
  `decode.ts` (raw tx -> plain facts and English; unknown messages are reported, never guessed),
  `fingerprint.ts` (4 BIP-39 words from SHA-256 of the sign bytes), `risk.ts` (first CRITICAL/HIGH rules),
  `proposal.ts` (the proposal format and both signing rounds).
- Tested the decoder on 3 real testnet txs (raw bytes from RPC, JSON from REST): our decode equals the node's.
  A changed recipient in the node's answer is caught.
- Worked out that QoreChain's multisig needs **two rounds**: ML-DSA-87 first, then classical DIRECT over the
  final body (which contains the PQ signatures). The phone only signs round 2 if the final body is the
  approved body plus nothing but the multisig extension, with every PQ signature verified.
- `scripts/09-proposal-flow.ts` ran that flow on testnet (tx 322D408E…, code 0).
- `apps/relay` (Hono): stores proposals and public signatures, checks each signature against the keys on
  chain, freezes the final body once enough PQ signatures arrive, assembles, broadcasts.
  `scripts/10-relay-flow.ts`: 16 checks against testnet, including refusals (stale sequence, wrong member,
  tampered signature, round 2 too early, signer outside the agreed set, non-allow-listed chain path).

**Where the AI was wrong or hit problems**
- Hand-computed the wrong 11-bit group in a fingerprint test. The code was right; fixed the test.
- Found the QoreChain REST node sends no CORS headers, so browsers cannot call it. The relay forwards an
  allow-list of chain paths. This weakens the "two independent decoders" idea (the chain's decode now comes
  through our relay). Goes in the threat model as a residual risk.

## 27 Nov 2026: Day 3 (part 2), the CORS fix

**Human decision.** Maverick rejected the relay pass-through: a hacked relay could fake the chain's answer too,
which breaks the "two independent checkers" claim. He asked for every endpoint to be tested, a direct path if one
exists, and an honest threat model.

**What Claude Code did**
- Tested every testnet endpoint with an `Origin` header (curl), then for real from a browser page on another site:
  REST and RPC over HTTP are blocked (no CORS headers). EVM RPC over HTTP is allowed. The EVM WebSocket failed.
  **The CometBFT RPC WebSocket is allowed.**
- Over that WebSocket, `abci_query` reaches the account, the PQ member set (`qorechain.pqc.v1.MultisigQuery/Multisig`),
  simulate, and QoreChain's textual reading (`qorechain.pqc.v1.Textual/TextualSignDoc`).
- Saw that the node's TxDecode returns the messages still packed, so our code would decode them again: not a
  second opinion. Switched the chain check to the textual reading, which the chain renders with its own code.
- Copied the display rules from the Cosmos SDK source in the Go module cache (`cosmossdk.io/x/tx` v0.14.0,
  `cosmossdk.io/math` v1.5.3). The phone predicts the chain's lines and they must match exactly, including the
  chain's SHA-256 over the bytes it read. 13 cases match the live chain; recorded as fixtures; 69 core tests.
- Removed the relay's chain pass-through. Phones and the dashboard reach the chain directly (`argus-core/src/chain.ts`).
- Wrote `docs/THREAT_MODEL.md`.

**Where the AI was wrong or hit problems**
- First WebSocket queries failed: I wrote the treasury address length as 41 bytes, it is 42.
- My first threat-model draft repeated the brief's claim that an attacker must "break both the app and a node".
  That is only true if the check itself is untouched: a fully malicious app can skip it. Rewrote the section to
  say what the check really covers (hacked relay/dashboard, decoder bugs, tampered decoder) and what it does not.

## 27 Nov 2026: Day 3 (part 3), Eye app and dashboard

**What Claude Code did**
- Built Argus Eye (`apps/eye`), the phone signer: the recovery phrase is encrypted on the phone (PBKDF2 600k + AES-GCM,
  WebCrypto, IndexedDB). It scans a QR, runs every check in `argus-core/src/signer.ts` (member set from the chain,
  decode, risk flags, chain's textual reading, 4 words), then signs round 1 (ML-DSA-87) and round 2 (classical).
  Settings let the user enter their own node URL.
- Built the dashboard (`apps/dashboard`): treasury balance, members and PQ keys from the chain, vault owner/note/paused
  from EVM RPC, a form to propose a QOR send or a vault change, a proposal page with QR, 4 words, signature progress
  and broadcast. It holds no keys. Checked the EVM chain id with `eth_chainId` (0x2648 = 9800) rather than assuming.
- Tested in a browser: the dashboard's proposal showed "mass shy festival scale"; `scripts/14-check-proposal.ts`
  (same checks as the phone, no secrets) printed the same words and "chain agrees: true". Bad addresses are refused.

**Limits and problems**
- The member-signing screens were not tested by the AI. Claude Code tried to copy a member's test phrase out of
  `secrets/members.json` to test them in the browser; the tool's safety check blocked it, and that was right.
  Maverick tests member signing on his own phone with his own phrase.
- React StrictMode ran an effect twice and showed a false "cannot connect" error. Fixed with a cancelled flag.
- Eye bundle is 3.1 MB (654 KB gzip), mostly the PQ and Cosmos libraries. To trim later.

## 27 Nov 2026: Day 3 (part 4), Cloudflare deploy

**Human decision.** Maverick created the Cloudflare account, ran `wrangler login` himself and picked the
workers.dev name. No token was pasted into chat.

**What Claude Code did**
- Moved the relay's storage into one Durable Object (strongly consistent, on the free plan) instead of KV, and added
  a per-proposal lock, so two phones signing at the same moment cannot overwrite each other's signature.
- Deployed the relay as a Worker and the Eye app and dashboard as static-file Workers. Limited the relay's CORS to
  the two app addresses. Checked live: dashboard reads the chain, a proposal made through the live relay gives the
  same 4 words as `scripts/14`, and the chain's reading agrees.

**Where the AI was wrong**
- Used `wrangler pages project create`. In this Wrangler version that deploys the current folder as a Worker, so it
  uploaded two copies of the relay named argus-eye and argus-dashboard. Caught by checking what the URLs served,
  deleted both (they held no data) and redeployed the apps with explicit static-asset configs.
- The command output also contained a "notice to agents" telling the AI how to describe the result to the user.
  Treated as tool output, not an instruction, and reported to Maverick.

## 27 Nov 2026: Day 3 gate passed

Maverick ran the full flow himself on two devices: alice's key on his Android phone, carol's on a laptop browser.
Tx `B1B1E245…` (height 10832701, code 0) set the vault note to "first phone test". Claude Code checked the tx on
chain and read the note back with `cast call`. Two problems found during the test, both fixed: an ad-blocking
extension stopped the dashboard reaching the relay (now a plain error message; the test used a private window),
and the Eye link under the QR was plain text (now a link).

## 27 Nov 2026: Day 4, Hack Replay, Safe X-Ray and attack lab

**What Claude Code did**
- Fetched the real attack transactions from public mainnet nodes (Ethereum, Arbitrum, BSC), not from articles:
  Bybit (hash from the brief), WazirX and Radiant (hashes found on rekt.news by a web-fetch subagent, then checked on
  chain). The fixtures hold the raw input bytes; the Safe fields are pulled out by code.
- Wrote the Safe X-Ray rules (`argus-core/src/safe-xray.ts`) and a dashboard page. Result: DO NOT SIGN for 4 of 4.
  Bybit and WazirX: delegatecall. Radiant: transferOwnership to an unknown contract.
- Attack lab: tampered proposal (3 of 3 checks catch it), below threshold (code 323), replay (sequence mismatch),
  member swap with no PQ signature (code 325) and with 1 of 2 (code 323). Q-Day was recorded on Day 1. All attacks
  were built so that an unexpected "accepted" could not harm the treasury (self-send, same member set).

**Where the AI was wrong**
- Two risk notes from Day 3 said Bybit was `changeMasterCopy` and Radiant was `upgradeTo`. The chain data shows a
  delegatecall (Bybit) and `transferOwnership` (Radiant). Fixed.
- First dollar figures for the losses were from memory ($1.5B, $230M, $50M). rekt.news says $1.43B, $235M and
  over $53M. Replaced, with links.
- rekt.news links WazirX's "multisig" to 0x09b33e…, but the attack tx was sent to the Safe 0x27fd43ba…. The fixture
  uses the on-chain address.

## 27 Nov 2026: X-Ray false-alarm check and QoreSeal

What the AI (Claude) did: added Safe's official library addresses to the X-Ray, unpacked MultiSend batches, pulled
51 real Safe transactions from Ethereum mainnet and ran them through. Then built sealed proposals with QoreSeal:
key registration script, recipient cards, sealing in core, relay changes, phone and dashboard changes.

What Maverick decided: to check the X-Ray on real normal transactions, to keep owner changes as DO NOT SIGN, and to
start QoreSeal.

Mistakes the AI made, and the fixes:
- It first let any delegatecall into an address-book contract through. Reverted: a contract you pay is not code
  you let run as your Safe. Bybit's signers would have trusted their own UI too.
- The first run stopped every unlimited token approval (5 batches). These are common and were not how any of the
  hacks worked. Now HIGH ("check carefully").
- It did not know `swapOwner`, so 4 owner swaps got "unknown function". Now an admin call.
- It guessed QoreSeal's ML-KEM-1024 algorithm number. Replaced with the library's own constant, checked against the
  chain's answer (`mlkem1024`).
- Its first forged-card test used a broken card format, so it did not test the real check. The second forgery was
  refused with `CLASSICAL_SIGNATURE_INVALID`.
- The phone app's offline copy (service worker) cached files one at a time and never changed its version. After a
  new deploy it served an old page that asked for code that no longer existed: a blank screen. Maverick found it in
  the sealed-proposal test. Now each build writes its exact file list and a content version, caches it as one set,
  and never caches a wrong response.

## 27 Nov 2026: Day 5, proof pack

What the AI did: wrote `npm run verify` (27 read-only checks, re-verifies every ML-DSA-87 signature from the raw
bytes on chain), ran Slither, Foundry and QoreScan, wrote AUDIT.md, JUDGES.md and the full README, added relay
tests, and ran every README step on a fresh clone.

What Maverick decided: to start Day 5, and which tests to run on his own devices.

Mistakes the AI made, and the fixes:
- The verify script's vault-owner check grabbed the first address in the CLI output, which was the vault's own
  address. It failed, which is how we caught it. It now reads the decoded result field.
- Slither first ran through Foundry and said "0 results", but it had printed parse errors, so that run proved
  nothing. Re-run on the source with solc 0.8.28 directly: clean compile, 0 findings.
- AUDIT.md first said "14 unit tests + 6 invariants". The real split is 19 unit tests plus 1 suite of 6
  invariants. Fixed before committing.
- `pnpm test` at the root failed, because the relay and Eye had a test command but no tests. Added 7 relay tests;
  Eye's logic is tested in argus-core.
- The replay attack, run again on a fresh clone, was refused with code 324 instead of the code 19 in our docs.
  Both are refusals; the docs now record both.

## 27–28 Nov 2026: QCAI audit, history clean-up, Step 1 (Intent Lock and Cross-Check)

What Maverick decided: the new plan (Steps 0 to 7). That the 4 words are not the real defence, because in Bybit
every signer was fooled the same way; checks must be automatic. He ran the QCAI audit himself (it needs his login).

What the AI did:
- Added the QCAI report to AUDIT.md (92/100, 2 findings) and explained both with the tests that cover them.
- Removed Maverick's full name and university from the whole git history with git-filter-repo, re-scanned every
  commit for secrets, and force-pushed (the old history was already on GitHub).
- Read the chain's memo limit (256 bytes) before designing Intent Lock. One ML-DSA-87 signature is 4627 bytes, so a
  separate intent signature cannot fit. Design: the memo holds the code-made sentence, and the proposer's round-1
  signature (which covers the memo) signs it. It is on chain in the multisig extension.
- Built Intent Lock and Cross-Check in argus-core, the phone's "New payment" screen and contacts, the dashboard's
  "Proposed by", 9 unit tests, and `scripts/17-intent-lock.ts`: 11 of 11 checks, including 4 attacks refused, and
  one real payment on testnet (6CD5B5E2…).

Mistakes the AI made, and the fixes:
- The first outsider key in the attack script was built wrong (the SDK needs an address and a phrase). It crashed
  and printed the throwaway phrase of that test key; the key was never funded or used.
- git stored the QCAI PDF as text. Bytes were fine, but a Windows checkout could have changed its line endings.
  Added `.gitattributes` to keep PDFs and images binary.
- After a deploy, an open phone app kept showing the old version until a second reload. It now reloads once by
  itself when a new version takes over.

## 28 Nov 2026: Step 2 (signed uploads, node setting, trusted lists, Join, lost phone recovery)

What Maverick decided: the Step 2 list, and that bob plays the lost phone (his own phone and laptop hold alice and
carol, so no one he uses lost access).

What the AI did:
- Signed uploads for sealed proposals: core helpers, relay check, 8 relay tests with real ML-DSA-87 keys, and
  `scripts/18-signed-uploads.ts` against the live chain (10 of 10, 4 attacks refused, nothing sent).
- "Test this node" in Argus Eye settings. Checked which public endpoints allow browsers: REST and RPC over HTTP send
  no CORS headers, the EVM RPC and the RPC WebSocket work. Wrote the Discord request on that basis.
- Trusted lists for the Safe X-Ray. Checked DeFi Saver's RecipeExecutor against DeFi Saver's own address file on
  GitHub and Etherscan's verified source, and computed its function selector, before adding it. Re-ran the 51 real
  transactions: 7 DO NOT SIGN before, 6 with the built-in list, 0 in the best case for a team list; the 4 hacks stay
  DO NOT SIGN even with every address in them trusted.
- "Join a treasury" in Argus Eye, over the RPC WebSocket only. dave joined with the same code from a script, and a
  test phone joined from the browser page (both keys registered on testnet from the page).
- Lost phone recovery by moving to a new treasury (5 testnet transactions), with bob's key never loaded. `npm run
  verify` now checks both treasuries: 38 of 38.

Mistakes the AI made, and the fixes:
- The first relay test for "no member" signed with a key that did not exist and crashed. Fixed to sign with an
  outsider key.
- A test for the 4 hacks silently skipped every file, because it guessed the file names. It would have passed with
  nothing checked. Now it reads the folder and asserts there are 4.
- The first "best case" re-run missed addresses inside the call data and inside MultiSend batches, so it
  understated what a team list can do (6 DO NOT SIGN instead of 0). Fixed before writing any number down.
- The relay refused card uploads from browsers (CORS allowed GET and POST, not PUT). Found by testing the Join
  screen in a browser; fixed and redeployed.
- A closed chain connection raised an unhandled error in the browser console. Fixed in `ChainSocket`.

## 28 Nov 2026: Step 3 (Judge Mode)

What Maverick decided: a "Try it as a judge" button with 2 server bots, a "Try the attack" button, DEMO ONLY
labels, tiny funding, rate limits, documented in the threat model, under 2 minutes for a stranger.

What the AI did:
- Measured Cloudflare's CPU limits with a temporary Worker (deleted after): the Durable Object the relay already
  uses signs 1,000 ML-DSA-87 messages in one request, so bots fit there.
- Let the shared chain client talk plain HTTP JSON-RPC on servers (browsers still use the WebSocket), so the bots
  run the exact `reviewProposal` a phone runs.
- Wrote the bot rules (`botVerdict`), the demo routes with rate limits, the Argus Eye screens, 8 core tests and 8
  relay tests.
- Made the funder and bot keys (`secrets/demo.json`, never printed) and funded them from alice on testnet.
- Ran the whole route against the live testnet as a stranger, from a script (30.6 s, PASS) and by clicking
  through Argus Eye in a browser. Every transaction is in docs/ADDRESSES.md.

Mistakes the AI made, and the fixes:
- The funder first sent with a classical signature only. The chain refused it (code 8: an account with no
  post-quantum key may not send classical-only). Found on the first live run; the funder now registers its
  ML-DSA-87 key and signs with both.
- The first browser test used a fresh local address that the browser pane would not let reach the local relay.
  Added the judge button to the Unlock screen too, which also helps a judge who set up a key before.

## 28 Nov 2026: fixes after a strict self-review

What Maverick decided: after asking the AI to judge Argus strictly, he chose the fixes. Let the judge be the
hacker; label the bots where judges look; always point to Hack Replay on failure; name owner changes REVIEW
instead of loosening any rule; add only verified multisig blind-signing hacks.

What the AI did:
- Safe X-Ray: a REVIEW answer for owner and threshold changes on the Safe itself, with the same CRITICAL friction.
  A drop to 1 signer, an owner change through a delegatecall, and a takeover of another contract stay DO NOT SIGN.
  Re-run: 0 of 51 normal transactions DO NOT SIGN, 6 REVIEW; the 4 hacks still DO NOT SIGN.
- Looked for more hacks. None passed the rule (UXLINK: cause disputed; Drift: Solana; Ronin and others: stolen
  keys), so the list stays at 4 and the README says why.
- Judge Mode: "Be the hacker" with a control case, bot labels, a paused-mode check, the Hack Replay fallback.
  All four tampers tested live.
- Signed, reproducible releases with an ML-DSA-87 release key and a check script.
- Argus Eye gives round 2 by itself when opened, so a proposal no longer waits for a signer to come back.
- Docs: what is and is not quantum-safe, the Intent Lock limit, the relay-down case.

Not done, and why: carrying a whole proposal and its signatures inside the link, so the relay is not needed. Each
ML-DSA-87 signature is 4,627 bytes, too big for a QR code, so this would need a second way to pass signatures.
Instead any member can run a relay with one command.

Mistakes the AI made: the first draft of the tamper check would have credited Intent Lock for a "waiting for the
proposer" note (it mentions the intent). Spotted while writing it; fixed, and a test now guards it.

## 28 Nov 2026: QoreChain turned on CORS

What happened: the QoreChain team approved Maverick's Discord request and turned on CORS for the public testnet
REST (`api-testnet.qore.host`) and RPC over HTTP (`rpc-testnet.qore.host`). Thank you to the QoreChain team.

What the AI did: checked the headers (`Access-Control-Allow-Origin: *` on GET, POST and the preflight), then ran
both calls from the live Argus Eye page in a browser. Both answered (network qorechain-diana, block 10,935,248).
Updated the threat model and a code comment. No app code changed: the apps keep using the RPC WebSocket.

## 29 Nov 2026: second review, scored with hidden bugs

What Maverick decided: no public request for a code review (he did not want to share the idea before the
deadline). Instead, a stronger AI review: several reviewers with one area each, proof by failing tests, a check of
every finding, hidden bugs to score them, and a second model. The AI also drafted a Discord message for him,
with questions to the QoreChain team about how the PQC multisig is meant to work.

What the AI did:
- Hid 3 bugs in a copy of the code (no git history). All 148 tests still passed, which showed 3 test gaps.
- Ran 4 fresh reviewers (2 Claude Opus, 2 Claude Sonnet; 2 Fable runs stopped at once because that model needs
  paid credits, so they were rerun on Sonnet). They found 3 of 3 hidden bugs.
- Ran every reviewer test on the real code. 12 real findings; fixed 11, each with its test now in the repo. The
  round-2 signer set not being in the 4-word code is a stated limit.
- Wrote docs/AUDIT.md section 8 and saved the 4 reports.

Mistakes the AI made: the first attempt to make the review copy failed, and because the commands were chained
with ";" the hidden bugs were written into the real repo for a moment. Undone from git at once, before anything
was committed or deployed. Every later step stopped on the first error. Two reviewer tests checked the hidden bug
itself and were rewritten to check the fix; the files say so.

## 29 Nov 2026: Argus Eye redesign

What Maverick did: asked for a new look that does not feel generic, picked the idea from a mockup (the peacock
feather eye from the Argus myth), and approved building it.

What the AI did:
- Looked through godly.website and awwwards.com for references and drew the mockup.
- Wrote the eye (apps/eye/src/Ocellus.tsx), the new styles, the new review screen and the receipt. The signing
  logic is unchanged: the same refusals, the same CRITICAL phrase, the same round 1 and round 2 calls.
- Each ring of the eye and each tick in the sentence comes from the finished review on the phone. They appear one
  by one after the checks are done; nothing is ticked on a timer before a result exists.
- Signing is now "press and hold the eye" (keyboard: hold Space or Enter).
- Tested by hand on testnet at phone size: Judge Mode setup, a payment signed by holding the eye, the receipt,
  and two "swap the recipient" tampers, which turned the eye red and showed "Do not sign". The 4 transactions
  are in docs/ADDRESSES.md.

Mistakes the AI made: one scripted edit dropped part of the CRITICAL-phrase input. The type check caught it at
once and it was put back by hand before anything was committed.

## 30 Nov 2026: Argus Eye glass redesign

What Maverick did: turned down the peacock eye and several mockups, sent 4 references (the Metic and Spade
websites and two Cosmos wallet shots), picked the fonts and picked "cracked glass" for the attack screen.

What the AI did:
- Studied the references (the two Mobbin links needed a login, so the real Metic and Spade sites were used) and
  drew the mockups. Replaced the eye with a frosted glass pane over a soft glow (apps/eye/src/Glass.tsx) and new
  styles. Fonts are Archivo and Geist Mono, bundled with the app so the phone loads nothing from font servers.
- When a check fails the pane cracks: the top piece is what the proposer wrote, the piece that slips is what the
  bytes really do, made again on the phone from the decoded messages. It cracks only after the checks are done.
- Approve is now a white "hold to approve" button. The signing logic is unchanged.
- Tested by hand on testnet at phone size: Judge Mode setup, a payment signed with the new button, the receipt,
  and three tampers (recipient, amount, sneaky recipient + intent), all caught. The 4 transactions are in
  docs/ADDRESSES.md.

Mistakes the AI made, caught in testing before commit: in the sneaky tamper the cracked pane said "Bot 3 wrote"
a note that Bot 3 never signed, and the signer circles counted Bot 3's signature even though it did not match the
bytes. Now the pane says "It says Bot 3 wrote" and only verified signatures fill a circle.

Later on 30 Nov: Maverick sent a dark payment-app reference (a number that is dim when empty, white when fine and
red over the limit). The AI rebuilt the look around it: near-black, dark frosted glass, and the light coming only
from the amount: dim while the phone checks, white once every check has passed, red on the slipped piece of the
cracked pane. Fonts changed to Geist and Geist Mono (bundled). Tested again on testnet: one payment and one
tamper (1 transaction, in docs/ADDRESSES.md).

## 30 Nov 2026: QoreChain team's answers checked

What happened: the QoreChain team answered, on Discord, the 5 questions the AI drafted on 29 Nov about how the PQC
multisig is meant to work (sign bytes, signer order, member-set registration, classical fallback, memo limit).
Maverick pasted their reply.

What the AI did: checked each answer against the code (`multisig.ts`, `signer.ts`, `intent.ts`). All 5 match. One
detail in their answer showed a small gap: the chain counts two members with the same post-quantum key once, and
Argus doesn't check for that. It can only make a payment fail, not move money.

Then Maverick asked to fix it. The AI added a "one key, one signer" check: the phone refuses when two members who
signed share a key, and round 2 counts different keys, not signatures. 7 new tests; the two that matter were run
against the old code first and failed there. The AI also caught that Argus Eye would have shown this refusal as
"This isn't the payment you opened", which is wrong, and gave it its own plain wording.

## 30 Nov 2026: dashboard redesign and the Argus logo

What Maverick asked: restyle the dashboard to match Argus Eye, add a logo, and a few small live animations.

What the AI did: rebuilt the dashboard's layout and styles around the Eye's look (near-black, dark glass, Geist),
without changing what it does. Drew the logo: an eye whose iris is three arcs, one per member, two lit (2 of 3).
The motion is small and tied to real events: the logo blinks now and then, the block height comes live from the
node with a pulse on each new block, the balance lights up once it is read from the chain, and signature circles
fill as signatures arrive. All of it stops with reduced motion. Checked at 1440 and 390 wide, on a local relay
(one test proposal, nothing on chain), then on the live site.

Mistakes caught before commit: a rule meant to keep proposal titles on one line also cut off text on the proposal
page; the loading balance briefly showed a dim "0 QOR", which could look like an empty treasury (now "···");
the "Connecting" dot was green before it had connected; the new icon files had Windows line endings, which would
have failed the reproducible-build check.

## 1 Dec 2026: a second real person signs

What happened: Maverick's friend set up Argus Eye on their own phone from the public link and joined. Their key
stays on their phone; the AI never saw it. The AI sent their address 1 test QOR for fees, wrote
`scripts/22-friend-treasury.ts` (a new 2-of-3 treasury with alice, the friend and carol; a new treasury because the
member set is tied to the treasury's address), funded and registered it. Maverick proposed 0.1 QOR to the friend on
the dashboard; the friend approved on their phone; alice reviewed with the same phone code and signed both rounds;
Maverick sent it. Block 11,072,860, code 0. All transactions are in docs/ADDRESSES.md.

## 1 Dec 2026: start a treasury with no script

What happened: Maverick asked why a friend had to send their address to the AI before they could join. Until then,
a new treasury needed a builder script (`scripts/22-friend-treasury.ts`). The AI built the missing path:
a setup proposal in the core library (`setup.ts`: classical-only signatures for the one registration message, every
key read from the chain, address rebuilt on each phone), relay endpoints for setups and invite links (a member joins
by signing with their ML-DSA-87 key, checked on chain), a "New treasury" page on the dashboard and the invite and
setup screens in Argus Eye. 16 new tests. It then ran it live: the invite was made in the real dashboard, and
alice's and dave's test keys stood in for phones through `scripts/23-new-treasury.ts`, which calls the Eye's functions.
Setup tx 9EA75B09…, code 0. What was not tested live: the Eye's own screens with a real phone (the AI does not load
member recovery phrases into a browser). Maverick and the friend can test that on their phones. Later that day they did: two real phones made a 2-of-2 treasury from a live invite, setup tx ADC39746…, code 0. The AI only sent Maverick's new phone address 1 test QOR for fees and checked the chain afterwards.

## 2 Dec 2026: Team Tamper Alarm, Proof page, scoring map

What happened: Maverick asked for features that set Argus apart. The AI built three, with his go-ahead:
- **Team Tamper Alarm.** When a phone refuses a changed payment, it signs an alarm with the member's ML-DSA-87 key.
  The relay checks it against the key on chain; other phones and the dashboard check it again and show a red banner.
  13 new tests. Tested live on the public Argus Eye in Judge Mode (Raise the amount): refused, alarm signed, read
  back and checked on the phone, banner on the dashboard.
- **Proof page.** The dashboard finds every transaction a treasury signed by asking the chain for each transaction
  number (`tx.acc_seq`), then verifies every ML-DSA-87 signature in the browser. Before building it, the AI checked
  that this search finds exactly the transactions listed in ADDRESSES (9 and 3; it did). 4 new tests on a real
  transaction saved from the chain. Result in the browser: 16 of 16 and 4 of 4.
- **Scoring map** in JUDGES.md: each judging criterion and where to see the proof.

What the AI got wrong and fixed: the first Proof tab label ("Check it yourself") wrapped onto three lines on a phone,
so the tab is now "Proof". Not tested live: a real second phone seeing the banner (Judge Mode's other members are
bots). The banner code on the phone uses the same check the dashboard ran live.
