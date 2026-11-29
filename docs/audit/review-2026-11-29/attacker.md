# Attacker review: hostile relay (plus one malicious member)

Tests: `packages/argus-core/test/review/attacker.test.ts`, with the fixture `packages/argus-core/test/review/fixture.ts`.
The fixture has a fake honest QoreChain node (account, PQ member set, and a textual reading built from the node's own
chain id), a fake relay that serves any record I choose and logs every upload, and fresh throwaway keys.
Run: `cd packages/argus-core && npx vitest run test/review/attacker.test.ts` gives 7 failed and 1 passed. The one
that passes is the sanity test: an honest proposal passes every check. Nothing was broadcast.

## Findings

### F1. A phone that says "Do not sign" still gives its round-2 (classical) signature
- **Severity: medium.** The phone signs a proposal it refused and that the member never approved. The PQ 2-of-3 still
  holds on chain, so this alone does not drain the treasury. But it breaks the rule "never sign if the review fails",
  and it overrides one member's refusal (for example when their own chain check caught something that fooled another member).
- **Where:** `packages/argus-core/src/signer.ts:178` (`alreadySignedRound1` trusts `record.pq[slot]` when the proposal is not sealed),
  `apps/eye/src/App.tsx:267` (`if (r.alreadySignedRound1) setStage("waiting")` does not check `r.ok`), and
  `signer.ts:203-221` (`approveRound2` never checks `r.ok`).
- **Attack:** The relay puts junk in this member's round-1 slot. The review sets `ok=false`, because Cross-Check fails for
  the member's own slot. But `alreadySignedRound1` is still true, so ReviewView jumps to "waiting" and loops `approveRound2`.
  Members 1 and 2 have real PQ signatures in the final body, so `checkFinalBody` passes and the phone posts a classical
  signature. The screen shows "Do not sign" and "Signed. Waiting for the others…" at the same time.
- **Test output:**
  ```
  × F1 > non-sealed: alreadySignedRound1 believes the relay ... → expected true to be false
  × F1 > approveRound2 signs round 2 for a review that refused → expected [ { …(2) } ] to deeply equal []
    + "path": "/proposals/fa5c…46a2/classical", "slot": 2, "signature": "RahTnhew…"
  ```
- **Fix:** In `approveRound2`, throw unless `r.ok`. Set `alreadySignedRound1` only when the stored signature verifies (for sealed and non-sealed). In App.tsx, go to "waiting" only when `r.ok`.

### F2. The Intent Lock sentence shows only the first coin of a payment
- **Severity: medium.** A malicious proposer can move more than the signed sentence says. Every other phone then shows
  a green "The transaction does exactly this." The full list under "What it does" is right, but Intent Lock is the main defence and it gives a false pass.
- **Where:** `packages/argus-core/src/intent.ts:33` (`coins(m.amount.slice(0, 1))`).
- **Attack:** Member 1 proposes a MsgSend of `1 QOR + 50,000 uusdc` (or any other token the treasury holds) to an address
  they control, with the intent "Pay 1 QOR to qor1…". `intentSentence` makes the same sentence from the bytes, so
  `checkIntent` passes. No risk flag fires. Member 3's phone gets `ok=true` and shows "Pay 1 QOR". A hacked dashboard can do
  the same on the path where the proposer confirms a dashboard-built action.
- **Test output:**
  ```
  × F2 > a malicious proposer sends 1 QOR + 50,000 USDC; ... passes as an exact match → expected 0 to be greater than 0
  × F2 > end to end: member 3's phone gives ok=true and shows only 'Pay 1 QOR' ... → expected true to be false
  ```
- **Fix:** Put every coin in the sentence (`coins(m.amount)`), or refuse a MsgSend with more than one denom.

### F3. The proposal's chain id is never compared with the chain the phone checks
- **Severity: low.** The phone shows "Chain id: qorechain-diana" but signs over `p.chainId`, which the relay chose. That
  breaks the threat model's claim that the signed bytes bind the chain id. To use it, the attacker needs another chain
  where the same treasury has the same account number, sequence and member keys (a fork, a new testnet, or a mainnet that reuses keys).
- **Where:** `packages/argus-core/src/proposal.ts:323-358`. `checkProposal` receives `chain.chainId` and never uses it. `signer.ts:126`.
  Sign bytes use `p.chainId` (`proposal.ts:306`), and so does the round-2 sign doc (`proposal.ts:416`). The textual check uses
  `opts.chainId` (`signer.ts:159`). The same gap exists for sealed proposals: the envelope is bound to `opts.chainId`, but `p.chainId` inside it is free.
- **Attack:** The relay serves a proposal with `chainId: "qorechain-mainnet"`, signed by the proposer. Every check passes.
  The chain lines show diana, and the round-1 and round-2 signatures are valid only on the other chain.
- **Test output:** `× F3 > relay serves a proposal for another chain id ... → expected true to be false` (`r.ok` is true)
- **Fix:** In `checkProposal`, add `if (p.chainId !== chain.chainId) out.push("wrong chain")`.

### F4. Any fee passes with no warning, and the fee is not in the intent
- **Severity: medium.** Money leaves the treasury with no flag. A hacked dashboard alone can do it on a proposal the
  proposer confirms, because the sentence still matches. The fees go to the fee collector or validators, not straight to
  the attacker, unless the attacker is or pays a validator. That is why this is not rated high.
- **Where:** `packages/argus-core/src/risk.ts:343-349` (no fee rule) and `intent.ts:28-49` (the fee is not in the sentence).
- **Attack:** A 1 QOR payment with gas 200,000 and a fee of 100,000 QOR. The proposer signs it, and member 3's phone gives
  `ok=true` with no flag. The fee shows only as a grey "Fee:" line.
- **Test output:** `× F4 > a 1 QOR payment with a 100,000 QOR fee passes with no flag ... → expected false to be true`
  (here `ok=true` and `fee = "100000 QOR (gas 200000)"` both held)
- **Fix:** Flag CRITICAL (typed phrase) when the fee is above about 2x gasLimit × 0.15 uqor, or above a small fixed cap.

### F5. A member-set change is matched on only 32 bits of each key hash
- **Severity: medium.** A malicious proposer, or a hacked dashboard on the proposer-confirm path, can swap a member's
  ML-DSA key for one they ground to the same 8-hex SHA-256 prefix. That is about 2^32 ML-DSA-87 key generations: hours on
  rented machines. The intent sentence then matches the honest one exactly. Only the full hash in the collapsed "What the
  chain shows" lines differs. This change gives post-quantum control of a slot to the attacker.
- **Where:** `packages/argus-core/src/intent.ts:42` (`h.slice(0, 8)`). The algorithm id is also left out of the sentence.
- **Attack:** Intent "Replace the member set: 3 members (keys aaaaaaaa, bbbbbbbb, cccccccc), 2 must sign". The bytes hold a
  different third key whose hash also starts `cccccccc`. `checkIntent` reports no problems.
- **Test output:** `× F5 > a replacement set whose key hashes share the first 8 hex digits passes Intent Lock ... → expected 0 to be greater than 0`
  (The test uses key hashes I wrote by hand. I did not grind a real collision.)
- **Fix:** Compare the full key hashes (and the algorithm id) in `checkIntent`, and show at least 64 bits on screen. Keep the short form for display only.

## Unproven concerns (no failing test)
- **A lying node working with the relay can fake who signed.** The account, the PQ member set and the textual lines all
  come from one node with `prove:false`. A node that returns the real key for this phone's slot and attacker keys for the
  other slots makes Cross-Check say "Member 1 signed exactly these bytes" and makes Intent Lock accept the attacker as the
  proposer. The phone's own decode still shows the real payment, so this fakes who approved it, not what it does.
- **The proposal id and the 4 words do not cover `classicalSigners` or the signer-info mode bits.** A0 removes the signer
  infos. The relay can swap the round-2 set under the same id. This does not move funds, and the threat model mentions it.
- **Raw bytes are never checked to be canonical.** Round 2 signs DIRECT over the raw `authInfoBytes`. The phone reads
  those bytes with ts-proto, which keeps only the last copy of a repeated sub-message such as `fee`, while Go merges the
  copies. So the phone could read a different fee from the chain. QoreChain's own A0/PQ check should refuse such a
  transaction, but I did not prove that against the Go code. Fix as defence in depth: refuse unless
  `encode(decode(x)) == x` for both the body and the auth info.
- **The memo's "to:" label is shown as the proposer's own words**, even on the proposer's own phone for a dashboard-built
  action, where a hacked dashboard wrote it. It is never checked against the phone's contacts. That suits address
  poisoning ("Bob (designer)" next to the attacker's address).
- **`title` comes from the relay and is not signed.** AutoFinish shows it when there is no intent (only on error lines). Low.

## What I checked and found fine
- The id is bound to the bytes (`proposalId(p) === id`). A sealed envelope is bound to treasury, sequence and id through its AAD, and its inside is re-checked against the outside.
- The treasury, account number, sequence and multisig pubkey come from the chain. The signer info's pubkey, sequence and DIRECT modes are checked, and the signer set must equal the threshold.
- Cross-Check verifies every stored PQ signature against the chain key. Junk, a key outside the set, or another slot is refused.
- Intent Lock: the proposer slot must exist and the proposer's real signature must be present. A forged "member N" is refused.
- `checkFinalBody`: the B0 bodies must be equal, there must be exactly one extension, every signature must verify, and the body must re-encode exactly. The relay cannot slip a change into round 2.
- The textual prediction refuses extension options, tips and unknown messages. Its hash line ties the node's answer to the bytes.
- AutoFinish requires `r.ok` and (in practice) a verified signature of this member's own.
- For sealed proposals, `alreadySignedRound1` verifies this member's own signature. `pqSlots` from the relay is still checked by `checkFinalBody`.
