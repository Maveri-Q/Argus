# Judge Mode + relay review

Tests: apps/relay/test/review/judge-ordinary.test.ts and judge-demo-mocked.test.ts. Run: `pnpm --filter @argus/relay test` (or `pnpm vitest run test/review` in apps/relay). All 5 tests FAIL on current code (5 failed, 0 passed). The second file mocks the chain helpers (fundDemo, fetchBalances, fetchBaseAccount, reviewProposal) with vi.mock.

## Findings

### F1. Per-visitor limit trusts X-Forwarded-For (medium)
Why: the "3 per visitor per day" cap is bypassed with one header, so one person can burn the whole daily quota (20 treasuries, about 14 QOR) and lock out every real judge.
Where: apps/relay/src/demo.ts:~97 (`c.req.header("x-forwarded-for")?.split(",")[0] ?? c.req.header("cf-connecting-ip")`).
Attack: on Cloudflare the client can send its own X-Forwarded-For and the first entry is the client's. Every request with a fresh fake value and a fresh throwaway key gets a new counter. The only cap left is perDay=20, which one script exhausts, so Judge Mode is down for everyone for the day, repeatable daily. Funder loss is about 14 QOR/day (20 x 0.7 + fees).
Test: judge-ordinary.test.ts "F1": limit seeded for cf-connecting-ip 203.0.113.7; the request sends that IP plus `x-forwarded-for: 10.9.9.9`.
Failing output: `expected 500 to be 429` (it got past the limit and tried the chain).
Fix: use `cf-connecting-ip` for the visitor key and never trust x-forwarded-for.

### F2. /proposals/:id/broadcasted accepts any transaction from the treasury (medium)
Why: anyone can make the relay tell every phone "this proposal was broadcast, code 0" when it was not, or overwrite a real result. Relay data that misleads a phone.
Where: apps/relay/src/app.ts:~173-190 (checks only `tx.sender === r.treasury`, and does not restrict to sealed proposals).
Attack: POST the hash of any earlier committed tx sent by the same treasury (all public) to `/proposals/<id>/broadcasted`. The relay stores `broadcast: {hash, code: 0}` on a proposal nobody signed. It also replaces an existing broadcast record, including a real one.
Test: judge-ordinary.test.ts "F2".
Failing output: `expected 200 to be greater than or equal to 400`.
Fix: for plain proposals require hash == sha256(txBytes) (refuse if no txBytes); for sealed ones require the tx sequence to equal the proposal's sequence; never overwrite an existing broadcast.

### F3. Anyone can flood a treasury's proposal list and push real proposals out (medium)
Why: unauthenticated posts evict legitimate proposals from the only list phones read, and storage grows without bound.
Where: apps/relay/src/app.ts:~85-90 (POST /proposals has no auth or limit; list is `slice(0, 200)`). Same in POST /sealed.
Attack: a valid unsigned proposal for the treasury's current sequence needs no signature. The attacker posts 200+ variants (different memo or amount). The real proposal drops out of `/treasuries/:addr/proposals`. The records stay in storage forever. In Judge Mode the same applies to every demo treasury.
Test: judge-ordinary.test.ts "F3".
Failing output: `expected [ ...(200) ] to include '4203dccb3d0430e7...'`.
Fix: accept a new proposal only with a member-signed upload (like the sealed signature uploads), or cap pending proposals per treasury and never evict an older one that has signatures.

### F4. A funding attempt that fails after the transaction may have landed is never counted (medium)
Why: the funder can be paid out repeatedly with no rate limit applied.
Where: apps/relay/src/demo.ts:~108-116. `fundDemo` (sendOwnTx) throws "Sent (hash), but it is not in a block after 60 seconds" after the tx is already broadcast. The judge record and both counters are written only after success.
Attack: when the chain is slow the tx lands later but the relay has no record. The visitor retries: `getJ` is empty and the counters are unchanged, so the funder pays again, as many times as the visitor likes. Each retry also holds the global funder lock for 60 s.
Test: judge-demo-mocked.test.ts "F4" (fundDemo mocked to throw that timeout error).
Failing output: `fundDemo was called 8 times: expected [ 500, 500, 500, 500, 500, 500, ...(2) ] to include 429`.
Fix: write the per-visitor and per-day counters (and a pending judge record with the tx hash) before waiting for the block; on a timeout keep the record and resolve it on the next call instead of paying again.

### F5. /demo/tamper has no limit and no ownership check, so storage writes are unbounded (low-medium)
Why: one visitor can fill the Durable Object's storage, and anyone can write proposals into someone else's demo treasury.
Where: apps/relay/src/demo.ts:~176-205.
Attack: each distinct `uqor` or `to` makes a new proposal id and a new `p:<id>` record (about 8 KB with the 4.6 KB ML-DSA signature). Loop it. The call needs only the victim's public address, not a key, so an attacker can also plant tampered bot-signed proposals in another judge's treasury. They are served by id but not listed.
Test: judge-demo-mocked.test.ts "F5".
Failing output: `no limit hit; 40 stored proposal records from one visitor: expected false to be true`.
Fix: rate-limit per visitor and per address (for example 10 per day), and keep at most one tamper record per judge (overwrite a fixed key).

## Unproven concerns
- Title is not part of the proposal id (proposalSignBytes). The first poster of identical bytes sets the title shown in the list. The attacker needs the bytes before the dashboard posts them. Low.
- Cosign is unauthenticated and unlimited. Each call costs chain reads plus ML-DSA-87 signing, a CPU and RPC DoS lever on the single Durable Object. A third party can trigger bot round-1 signing on someone else's demo treasury, but only for proposals the human proposer has already signed (reviewProposal's waitingForProposer refusal), so no money moves.
- /demo/treasury is unlimited and does chain calls; the first call spends treasury gas for the member-set registration. It is locked per treasury, so low.
- Funder exposure by design: 20 treasuries/day at about 0.7 QOR plus fees is about 14+ QOR per day, every day. The 1 QOR floor is checked before funding, not after.
- If a bot or funder mnemonic is malformed, `/demo/status` returns the library's error text to anyone. I did not confirm the text contains words from the phrase (my probe run timed out).
- Two concurrent cosign calls could both try to broadcast (harmless: the second fails on sequence).
- `run()` and `app.onError` return raw `e.message` (RPC URLs and chain internals) to clients.

## Checked and found fine
- botVerdict: bank.send only, single message, QOR only, at most 0.1 QOR in total, from the treasury, no CRITICAL/HIGH, proposer must equal the human slot. The proposer must also have a valid round-1 signature (reviewProposal's waitingForProposer), so a third party cannot get a bot to sign a forged human intent.
- Bot choice in cosign always picks the first bot in the round-2 set, so the two bots cannot complete a 2-of-3 alone; the human's signature is always needed.
- Non-demo treasuries: cosign requires `demo:t:<treasury>`, set only after the judge record exists and the member set is on chain; the treasury address is derived from the bots plus the judge key.
- /demo/start: pubkey must match the address, bots and funder are refused, concurrent calls are serialised by the funder lock, one treasury per address (idempotent), the day cap holds under concurrency (single Durable Object).
- Ordinary routes: PQ and classical signatures are verified against on-chain keys before storing; duplicate posts do not overwrite; the PQ round freezes at the threshold; sealed uploads need the member's signed upload; overwriting another treasury's `p:<id>` is not possible because the id is the hash of the sign bytes.
- No bot or funder secret appears in any response I read (status returns addresses and balance only).
