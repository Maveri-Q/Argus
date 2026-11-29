# Bytes review: what a phone signs vs what it checks vs what the chain verifies

Scope: proposal.ts, multisig.ts, treasury.ts, signer.ts, textual.ts, intent.ts, decode.ts, seal.ts (upload bytes), test vectors, compared with qorechain-core at dbd55d1 (x/pqc/types/multisig.go, x/pqc/client/cli/multisig.go, app/ante_pqc_multisig.go). The real PQC multisig ante verifier lives in the closed "full build" (x/pqc/ante_multisig.go is not in the public repo), so chain-side behaviour below comes from the public type code and its comments only.

Proof tests (all added by me, all FAIL on current code):
- packages/argus-core/test/review/bytes-checkproposal.test.ts
- packages/argus-core/test/review/bytes-round2.test.ts
- packages/argus-core/test/review/bytes-helpers.ts (helper, not a test)
Run: `cd packages/argus-core && npx vitest run test/review/bytes-`

## Findings

### 1. The chain id inside the proposal is never checked (medium)
- File: packages/argus-core/src/proposal.ts:70-73 (`checkProposal` takes `chain.chainId` and never reads it). Signing uses `p.chainId` from the relay at proposal.ts:49-60 (round 1) and in `round2SignDoc` (round 2).
- Attack: `chainId` in the proposal is relay/dashboard supplied. The phone checks account number and sequence against its own node, and the textual check compares the phone's *configured* chain id with the node's, but `p.chainId` is compared to neither. A hostile dashboard (it also controls the QR id) can hand over a proposal with `chainId = "<another chain>"`. The phone shows testnet data, then signs ML-DSA-87 (round 1) and secp256k1 SIGN_MODE_DIRECT (round 2) over bytes bound to the other chain. If the same multisig address exists there with the same account number and sequence (same member keys; small counters collide easily on a second testnet or a later mainnet), the signatures execute there. The threat model's "replay across chains" row assumes the bytes bind the right chain id, but nothing makes the phone check that.
- Test: bytes-checkproposal.test.ts, "checkProposal refuses a proposal whose chainId is not the chain the phone is talking to".
  Output: `AssertionError: expected false to be true` at bytes-checkproposal.test.ts:14 (the problems list says nothing about the chain).
- Fix: in `checkProposal`, `if (p.chainId !== chain.chainId) out.push("proposal is for another chain")`.

### 2. `approveRound2` signs without looking at whether the review passed (medium)
- File: packages/argus-core/src/signer.ts:203-222. Caller: apps/eye/src/App.tsx:267 (`if (r.alreadySignedRound1) setStage("waiting")`), then the effect right below calls `approveRound2(review, ...)`.
- Attack: `approveRound1` throws if `!r.ok`; `approveRound2` never reads `r.ok` or `r.refusals`. When a phone reopens a proposal it already signed round 1 on, the Eye goes straight to "waiting" and then to round 2, even if the fresh review says "The chain reads this transaction differently", "Member N's signature does not match these bytes", "your key on chain is not the one registered", or the sequence moved on. Only `checkFinalBody` guards it. Combined with finding 3 (the relay can change the round-2 set under the same id after round 1), a phone gives a classical signature over a SignDoc it was just told to refuse. AutoFinish.tsx does check `r.ok`; the manual path does not.
- Test: bytes-round2.test.ts, "does not give the classical signature when the review has refusals".
  Output: `AssertionError: promise resolved "{ done: true }" instead of rejecting` (bytes-round2.test.ts:44). A classical signature was posted to the relay with `ok:false`.
- Fix: first line of `approveRound2`: `if (!r.ok) throw new Error("Refusing to sign: " + r.refusals.join(" "))`, and in App.tsx do not go to "waiting" when `!r.ok`.

### 3. The proposal id and the 4 words do not cover the round-2 signer set or any signer info (low-medium)
- File: packages/argus-core/src/proposal.ts:49-64 (`proposalSignBytes` uses `multisigAuthInfoA0`, which drops `signer_infos`, so the classical bitarray, mode infos and sequence are outside the id; `proposalId` and `proposalFingerprint` are just hashes of that). Round 2 signs the raw `p.authInfoBytes` (`round2SignDoc`).
- Attack: dropping signer_infos from A0 is how the chain defines the PQ sign bytes, so the PQ signature cannot cover it. But Argus reuses that same hash as the proposal id and as the 4 words members compare. So the relay or dashboard can serve different phones different `classicalSigners` + `authInfoBytes` under one id and one set of 4 words (for example {0,1} to one phone, {1,2} to another, or a member who cannot sign). `checkProposal` only checks the set is internally consistent and of size k. Nobody ends up signing something not approved (B0 and A0 are fixed), but the relay can split the phones so round 2 never completes, and the fingerprint comparison gives no warning. The threat model says "the agreed round-2 signer set is checked by the phone alone", but the phone has nothing to check it against.
- Test: bytes-checkproposal.test.ts, "two proposals that differ only in who must sign round 2 get different ids".
  Output: `AssertionError: expected 'a9ac68ba...' not to be 'a9ac68ba...'` at bytes-checkproposal.test.ts:29. `checkProposal` returns [] for both and the ids are equal.
- Fix: make Argus's own id `SHA-256(signBytes || sorted classicalSigners || sha256(authInfoBytes))` (the id is an Argus concept, not a chain one) and show those 4 words.

### Already covered by another reviewer's file (not duplicated)
packages/argus-core/test/review/intent-review.test.ts already fails on: MsgSend sentence shows only the first coin (`coins(m.amount.slice(0, 1))`, intent.ts:35-36; I reproduced it independently), the member-set sentence binds only 32 bits per key, the fee is in neither sentence nor risk flags, async gas settings are missing from the sentence. The first is a real byte-coverage hole of the same class as this review: the bytes the phone signs are not all covered by the sentence it compares.

## Unproven concerns (no failing test)

1. Raw `authInfoBytes` is signed in round 2 but only its decode is checked. Duplicate fields (cosmjs-types last-wins vs gogoproto merge), non-canonical varints, or unknown non-critical fields (field number >= 1024) pass `checkProposal` and the id, and are not in the textual request (textual.ts re-encodes `fee`/`tip` with a stand-in signer, so "Hash of raw bytes" is over the re-encoding, not the signed bytes). I believe the chain recomputes A0 from its own decode, so a mismatch would make the PQ signatures fail (stall, not theft), but I could not confirm because the ante is closed source. Fix: require `AuthInfo.encode(AuthInfo.decode(raw)) == raw` in `checkProposal`.
2. Sealed flow: `approveRound2` builds the final body from the relay's `pqSlots` (signer.ts:208-210). Any set of at least k valid PQ signatures passes `checkFinalBody`, so the relay can give different phones different `pqSlots`. They sign different bodies and the final assembly fails on chain. Stall only. Fix: derive the slots deterministically (for example the k lowest signed slots).
3. `ms.members[i]` (chain's member addresses) is never compared with the classical member order (`memberAddrs`) in `reviewProposal`. The chain enforces it at registration (error 328), so this relies on a single node's honesty.
4. The chain stores no PQ member keys; a signature is checked against the key the member account holds "at that moment" (multisig.go comment). A member rotating their ML-DSA key between round 1 and broadcast silently invalidates their signature, and phones do not recheck at broadcast. Liveness only.
5. The member-set sentence uses 8 hex chars (32 bits) of each key hash and `describeIntent` shows only a key count. A swap using a ground key whose hash prefix matches is conceivable for a funded attacker (about 2^32 ML-DSA keygens).
6. `BigInt(p.accountNumber)` and `BigInt(p.sequence)` accept "0x5", " 5 " and "" (= 0n), and `setBigUint64` wraps at 2^64. `checkProposal` compares exact bigints so no mismatch results today, but one number has many accepted spellings in the relay JSON.
7. `buildMultisigExtension` throws (instead of returning a problem) on a wrong-length signature, so `checkFinalBody` can throw rather than list a problem. It refuses either way.

## What I checked and found fine
- `multisigSignBytes`, B0/A0, bitmap (LSB-first), `Signers` strictness, member possession bytes: match Go (x/pqc/types/multisig.go) field for field. test-vectors/multisig.json comes from Go code.
- `compactBitArray` (MSB-first, extraBitsStored = n % 8), ascending classical signer order and `assembleMultisigTx` match SDK conventions. `checkProposal` verifies bitarray, extra bits, all-DIRECT mode infos, count == classical threshold, a single signer info, the multisig key equal to the chain's, and the sequence.
- Replay: sign bytes bind chain id, account number, sequence and the raw treasury address with length prefixes (no sliding). `checkProposal` ties account number and sequence to the chain. The only gap is that `p.chainId` itself is not checked (finding 1).
- `checkFinalBody`: B0 equality, exactly one multisig extension, strict bitmap, every signature verified against the chain's keys, and the "encoded the standard way" re-encode check blocks unknown fields and re-ordering. The round-2 body is always the canonical re-encode, so unknown fields in the raw body never reach the chain.
- The relay cannot change body, memo, messages or fee without changing the id (B0 and A0 are hashed). The textual check sends the raw body bytes, its "Hash of raw bytes" is bound to them, and the chain-id line is compared with the node's.
- Intent memo parse and round trip (`|` separators) fails closed on ambiguous sentences. Upload auth bytes use fixed-width hex fields, so no ambiguity. Seal AAD binds treasury, sequence and id.
- Fee payer/granter flagged HIGH; tip and non-critical extensions refused by `expectedScreens`; the hybrid extension is rejected in the approved body and stripped from B0 like Go.
