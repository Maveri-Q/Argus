# Intent Lock / decoder / risk review

All tests: `packages/argus-core/test/review/intent-review.test.ts` (run: `npx vitest run test/review/intent-review.test.ts` in packages/argus-core). Result on current code: **9 failed (9)**. Each test fails at the assertion named below; earlier assertions in the same test pass.
Read-only probe used for F1: `packages/argus-core/test/review/probe-textual.mts` (asks the public node's TextualSignDoc, broadcasts nothing).

## Findings

### F1. Multi-coin payment: the intent sentence shows only the first coin
- **Severity: high.** The headline check says "The transaction does exactly this" over a sentence that leaves out most of the money, and the live chain check does not catch it.
- **Where:** `packages/argus-core/src/intent.ts:33` (`coins(m.amount.slice(0, 1))`, used for both "Pay" and "Move"). No risk flag either (`risk.ts:44-46`, bank.send only checks `from`).
- **Attack:** A hacked dashboard builds a "complex action" MsgSend with amount `[1 ibc/0471F1C4..., 1000000000 uqor]` to the attacker. Coins must be sorted, and `ibc/...` sorts before `uqor`, so the sentence is "Pay 1 ibc/0471... to qor1evil". Intent Lock passes on every phone and the green line says it is exactly this. The 1000 QOR shows only lower down in "What it does" and the collapsed chain lines. The treasury only needs 1 unit of any metadata-less denom; anyone can send it dust. I checked the live node: it renders `1 ibc/0471..., 1'000 qor`, the same as Argus predicts (`diff: []`), so the chain check passes. (erc20: denoms are refused by the chain check because the node uses their display units.)
- **Test failure:**
  ```
  × F1 > the sentence the phone certifies as 'exactly this' mentions the 1000 QOR
    Expected: "1000 QOR"
    Received: "Pay 1 ibc/0471F1C4E7AFD3F07702BEF6DC365268D64570F7C1FDC98EA6098DD6DE59817B to qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm"
  × F1 > a payment of several denoms gets at least a warning
    → expected 0 to be greater than 0
  ```
- **Fix:** use `coins(m.amount)` in the sentence (all coins), and flag any non-uqor denom (at least HIGH).

### F2. Member-set change: the sentence binds only 32 bits of each key, and not the algorithm
- **Severity: medium.** This is the CRITICAL "swap a member" path. The 8-hex prefix is the only key detail the signer is shown in words, and 32 bits can be ground.
- **Where:** `packages/argus-core/src/intent.ts:42` (`h.slice(0, 8)`; `algorithmId`, `sender` and proofs of possession are not in the sentence). `describeIntent` (`decode.ts:258` onward) shows no keys at all.
- **Attack:** An attacker grinds an ML-DSA-87 key whose SHA-256 starts with the same 8 hex digits as a real member's (about 2^32 keygens, a few CPU-days, and it parallelises). A hacked dashboard proposes "Replace the member set" with that key in place of a member. Signers compare the prefixes in the sentence with their own and see a match. Intent Lock passes, because the sentence is the same for both key sets. The typed CRITICAL phrase does not help, because the words look right. A changed `algorithmId` also gives the same sentence.
- **Test failure:**
  ```
  × F2 > different keys give a different sentence
    → expected 'Replace the member set: 3 members (ke…' not to be 'Replace the member set: 3 members (ke…'
  × F2 > a different signature algorithm gives a different sentence
    → (same)
  ```
- **Fix:** put the full key hashes (or at least 128 bits each) and the algorithm id into the sentence/screen. If the memo is too short, refuse to show a short form as "exactly this".

### F3. The fee is not in the sentence and is never flagged
- **Severity: medium.** A hacked dashboard can burn the treasury into fees and every check passes. The fee goes to validators, not the attacker, so this is loss rather than theft.
- **Where:** `packages/argus-core/src/risk.ts:69-74` (no fee check); `intent.ts:28-49` (no fee in the sentence). The dashboard picks `gas`, and `proposal.ts:196` sets fee = gas × 0.15 uqor.
- **Attack:** The dashboard builds an honest-looking action with gas 6.7e12, so the fee is 1,000,000 QOR (or the whole balance). The sentence, Intent Lock, Cross-Check and chain check all agree. The only sign is one muted "Fee:" line. No flag means no typed phrase.
- **Test failure:**
  ```
  × F3 > a fee of 1,000,000 QOR (the dashboard picks the gas) raises a flag
    → expected [] to not deeply equal []
  ```
- **Fix:** flag a fee above a small cap (e.g. > 1 QOR or gas > 2,000,000) as HIGH/CRITICAL, and add the fee to the sentence when it is over the cap.

### F4. An almost-unlimited approval is not flagged
- **Severity: low.** `approve(x, 2^256-2)`, or `2^255`, gives the same power as the max value, but it shows no warning.
- **Where:** `packages/argus-core/src/risk.ts:55` (`=== MAX_UINT256`).
- **Attack:** A hacked dashboard proposes `approve(attacker, 2^256-2)` on a vault token. It is not CRITICAL and not HIGH, so it looks like a normal approval. The number is shown in digits, but nobody reads a 78-digit number.
- **Test failure:**
  ```
  × F4 > approve(spender, 2^256 - 2) is HIGH like 2^256 - 1
    → expected false to be true
  ```
- **Fix:** flag `approve` amounts above a threshold (e.g. ≥ 2^128, or more than the token's supply) as unlimited.

### F5. The EVM target contract is never checked to be a 20-byte address
- **Severity: low** (it could be higher; see the caveat). What gets called is unclear, and a long look-alike string is accepted with no flag.
- **Where:** `packages/argus-core/src/decode.ts:135` (only lower-cased), `intent.ts:38`, `risk.ts` (no format check).
- **Attack:** targetContract = `0x9b5a…38b7` (the vault) followed directly by `000…dead`. The sentence starts with the vault's address, so it reads as the vault at a glance. If QoreChain resolves this the way go-ethereum's `HexToAddress` does (it keeps the last 20 bytes), the call goes to the second address. Caveat: I could not check the chain's crossvm validation without broadcasting. If the chain rejects it, the only effect is a confusing screen.
- **Test failure:**
  ```
  × F5 > a target that is two addresses glued together is refused or flagged
    → expected false to be true
  ```
- **Fix:** in `decodeMessage`, require `^0x[0-9a-fA-F]{40}$` for EVM targets. Otherwise treat the call as unknown, which is CRITICAL, and return a null sentence.

### F6. Bidi-override and zero-width characters go into the intent sentence unescaped
- **Severity: low.** It can visually scramble later parts of the one-line sentence, but the per-message "What it does" list stays readable.
- **Where:** `packages/argus-core/src/intent.ts:38` (`JSON.stringify` does not escape U+202A–E, U+2066–9 or U+200B–F). The `clean()` at `intent.ts:51` does not strip them from labels and reasons either.
- **Attack:** `setNote("ok<U+202E>")` followed by `Pay 1000 QOR to qor1evil` in the same tx. On the phone, everything after the override in the intent `<p>` is drawn mirrored. So the payment part of the "signed intent" becomes hard to read, while the box still says it was checked.
- **Test failure:**
  ```
  × F6 > a setNote argument with U+202E (right-to-left override) is escaped or refused
    → expected false to be true
  ```
- **Fix:** escape every non-printable or format character (`\p{C}`) in args, labels and reasons as `\u{…}`, or refuse them.

### F7. Queued-call settings are not in the sentence
- **Severity: low.** Two different transactions get the same signed sentence. They are still flagged HIGH as queued.
- **Where:** `packages/argus-core/src/intent.ts:38` (only `", queued"`; `asyncGasLimit`, `asyncMaxFactor` and `sourceVm` are left out; `decode.ts` drops `sourceVm` entirely).
- **Attack:** A queued call's gas limit and fee factor (what the treasury may pay later) can be changed without changing the sentence. The chain's lines show them only to someone who opens the details.
- **Test failure:**
  ```
  × F7 > two queued calls with different async gas limits have different sentences
    → expected 'On EVM contract 0x9b5a797e9ed298f808e…' not to be 'On EVM contract 0x9b5a797e9ed298f808e…'
  ```
- **Fix:** add the async gas limit and max factor (and sourceVm) to the sentence and to `Intent`.

## Unproven concerns
- **Selector collisions:** `decodeCalldata` names a function by its 4-byte selector from `KNOWN_ABI`. A contract that is not ERC-20 or ArgusVault could give the same selector a different meaning, and Argus would still call it "transfer(...)". The textual check cannot see this (see the threat model).
- **Unquoted args in `describeIntent`:** string args are joined with ", " and no quotes, so `setNote("1, 2")` displays as `setNote(1, 2)`. The intent sentence quotes them, so this is cosmetic.
- **viem ignores trailing calldata and dirty upper address bytes.** Solidity usually behaves the same, but a hand-written contract could read the extra bytes.
- **Labels and reasons:** they are shown separately as "their words", but they can contain look-alike unicode (e.g. "Bob" in Cyrillic) or bidi characters (F6). They come only from the proposer's phone, so this needs a malicious proposer.
- **Proposal `title`** (`proposal.ts`, used in `AutoFinish.tsx:40` and as a fallback at :38) is not bound to the bytes. A hacked relay could make the auto-finish log name another payment. It only affects that log line.
- **Member number:** `member 01` parses to slot 0, so two different memos map to the same proposer. I found no way to mislead with it.

## What I checked and found fine
- Memo parsing tricks (` | to: ` / ` | why: ` inside the sentence or label, several separators, newlines). They only make the parsed sentence differ, and then the phone refuses. `intentMemo` refuses when its output does not read back the same.
- Member number edge cases (0, too high, huge, non-digits): refused by `checkIntent` or by the HEAD regex.
- `formatCoin` decimals and leading zeros: exact BigInt-free string maths, and it matches the chain's parsing of the same amount.
- Unknown message types, unreadable calldata, and non-EVM targets: the sentence is null, so the phone refuses, and they are CRITICAL.
- Messages from another address (bank `from`, crossvm `sender`): CRITICAL, and the chain needs that address's signature anyway.
- erc20: denoms with bank metadata in a send: the live chain check refuses them (display units differ).
- Multiple messages: each one appears in the sentence joined by "; ", and each is flagged separately.
- Extension options and tips: refused by the textual prediction. Fee payer/granter and non-critical extensions are flagged HIGH.
- Judge Mode `botVerdict`: it checks every coin, not just the first, so F1 does not affect the bots.
