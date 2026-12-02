# Argus threat model

Argus is a 2-of-3 (or k-of-n) post-quantum treasury on QoreChain testnet.
This page says what each defence stops, and what it does not. Where a risk remains, it says so.

## Who we defend against

| Attacker | Real example | Argus defence |
|---|---|---|
| Hacked website, dashboard or relay | Bybit, Feb 2025: Safe{Wallet}'s hosted JavaScript was swapped, signers approved a `delegatecall` that took over the wallet | Phones never trust the dashboard. Each phone decodes the raw bytes itself and asks the chain to read the same bytes. **Intent Lock:** the proposer's phone writes what the tx does into the memo and signs it; every other phone checks the bytes against that sentence. **Cross-Check:** every phone verifies each earlier ML-DSA-87 signature over the exact bytes it decoded. The 4 check words are now an optional extra |
| Malware on signers' laptops | Radiant, Oct 2024: 3 developer laptops infected, the UI showed one tx while the wallet signed another | The keys live on phones. The laptop only runs the dashboard. An attacker needs k phones and has to fool what each one shows |
| One insider, or one stolen phone | | The chain enforces k of n |
| A quantum attacker who has every classical key | "Q-Day" | The chain needs k ML-DSA-87 signatures. A classical-only tx is refused (code 325, tested on testnet, see ADDRESSES.md) |
| Replay of old approvals | | The signed bytes bind chain id, account number and sequence (Go `MultisigSignBytes`, tested byte for byte) |
| Swapping a member | | `MsgRegisterPQCMultisig` is flagged CRITICAL. It needs k approvals like anything else |
| Dangerous EVM admin calls | `transferOwnership`, `upgradeTo`, `renounceOwnership` | The risk engine flags them CRITICAL. The signer must type a phrase before signing |
| A bad Argus app build | supply chain | Installed, pinned app with a published build hash, hosted apart from the dashboard. The chain check catches a bad decoder, not a fully malicious app. Residual risk, see the end |

## The chain check (second opinion)

### What it does

Before a phone signs, it reads the transaction two independent ways:

1. **Argus's own decoder** (`packages/argus-core/src/decode.ts`) turns the raw bytes into plain English and
   predicts, line for line, how QoreChain will display them (`textual.ts`). The rules are copied from the Cosmos
   SDK code the chain runs (`cosmossdk.io/x/tx` v0.14.0, `cosmossdk.io/math` v1.5.3).
2. **The chain's own decoder**: the phone sends the same bytes to a QoreChain node
   (`qorechain.pqc.v1.Textual/TextualSignDoc`) and gets back the chain's lines.

The two must match exactly, or the phone refuses to sign. The chain's last line is a SHA-256 over the exact
bytes it read, so the node cannot show the lines of some other transaction without the phone noticing.

### How the phone reaches the chain (no Argus server in between)

Tested from a browser page on another site, 27 Nov 2026, and again on 28 Nov:

| Endpoint | From a browser |
|---|---|
| REST `https://api-testnet.qore.host` | Blocked on 27 Nov. **Allowed since 28 Nov** (`Access-Control-Allow-Origin: *`) |
| CometBFT RPC over HTTP `https://rpc-testnet.qore.host` | Blocked on 27 Nov. **Allowed since 28 Nov** (`Access-Control-Allow-Origin: *`, POST) |
| EVM RPC `https://evm-testnet.qore.host` | Allowed (`Access-Control-Allow-Origin: *`) |
| EVM WebSocket `wss://evm-ws-testnet.qore.host` | Failed to connect |
| **CometBFT RPC WebSocket `wss://rpc-testnet.qore.host/websocket`** | **Allowed** |

Over that WebSocket, `abci_query` reaches every query Argus needs: the treasury account, its post-quantum member
set, the textual reading, and simulate. Broadcast uses `broadcast_tx_sync` on the same socket. So the phone and
the dashboard talk to the chain directly, over TLS. The relay does not pass chain requests through, so it has
no way to change the chain's answer. Users can point the app at their own node.

On 28 Nov the QoreChain team turned on CORS for the public REST and RPC endpoints, after we asked on Discord.
Thank you. The apps still use the WebSocket, which works the same. The HTTP endpoints are now a second, separate
way a browser can check the chain.

### What it protects against

- **A hacked relay or dashboard (the Bybit pattern).** They only hand the phone bytes. The phone decodes those
  bytes itself and asks the chain about the same bytes, over its own connection. Neither the relay nor the
  dashboard sits between the phone and the node, so neither can change the chain's answer.
- **A mistake in Argus's decoder.** If our code misreads a field, its predicted lines differ from the chain's and
  the phone refuses. The failure is safe: no signature.
- **A tampered decoder part of the app.** If someone changes how Argus reads transactions but not the check, the
  chain's lines expose it.
- **Messages Argus cannot read.** The phone cannot predict their lines, so it refuses. The chain also refuses to
  read message types it does not know.

### What it does NOT protect against

- **A fully malicious Argus app.** The check runs inside the app. A build written by an attacker can skip it and
  show anything. The chain check does not stop that on its own. What helps: the phone app is installed (PWA) and
  pinned, its build hash is published, the code is open, and it is hosted apart from the dashboard. This is a
  residual risk (see the end).
- **A lying node alone** cannot make an honest phone sign something else: the honest phone's own decode shows
  the truth, so a fake answer can only make it refuse. We query one public node run by QoreChain, without state
  proofs (`prove: false`) or a light client. Users can point the app at their own node.
- **The meaning of an EVM call.** For a `MsgCrossVMCall` the chain shows the contract address and the call
  data (or its SHA-256 when longer than 35 bytes). It does not know the contract's ABI. So the chain confirms
  *which bytes* go to *which contract*, but "this is `setNote(...)`" comes from Argus's decoder only.
- **The classical signer set.** The chain will not read a multisig signer through this query, so the phone asks
  with a stand-in signer. Messages, memo, fee and timeout are the real ones. The agreed round-2 signer set is
  checked by the phone alone (`checkProposal`). It does not change what the transaction does.
- **Today's node settings.** The WebSocket check works because QoreChain's public node accepts browser
  connections today. If that changes, the app needs a user-chosen node or a proxy (below).
- **Social engineering.** The 4-word fingerprint only helps if signers really compare it with each other on a
  separate channel (a call, in person).

### If a proxy were ever needed

If the node stops accepting browser connections, the fallback is a **separate, storage-free proxy** that only
forwards a fixed list of read requests, plus a node-URL setting in the app. Be clear about what that costs:

- A hacked proxy **alone** cannot make an honest phone sign something else. The honest phone's own decode still
  shows the truth, and a fake chain answer can only make it refuse.
- But a proxy is one more thing on our side of the fence. If the same hosting account serves the app's decoder
  and the proxy, one break-in can change both what the app predicts and what "the chain" says. That is the Bybit
  pattern (one compromised hosting bucket). The second opinion is only worth something if it comes from outside
  our infrastructure. That is why we use the direct WebSocket, and why the relay has no chain pass-through.

## Residual risks (said plainly)

- If all k signers run a malicious Argus build, they can be fooled. The chain check runs inside the app, so it
  does not stop this, and the fingerprint words do not help either, because every bad build shows the same wrong
  words. This is the Bybit attack, aimed at Argus itself.
- The app is a web app served from a host. A hacked host could serve a bad build to people who load it fresh.
  What we do: every release lists the SHA-256 of each served file and is signed with an ML-DSA-87 release key;
  builds are reproducible; `scripts/release.mts check` compares the live site, a fresh build and the signature.
  What that does not do: a browser cannot refuse a page that fails this check, so it detects, it does not
  prevent. The release key is trusted on first use. Keep the app's hosting account separate and locked down.
- The relay can go down or hold proposals back. Then nobody can coordinate, though nothing on chain is at risk.
  Any member can run a relay with one command and point Settings at it. A proposal no longer stalls because a
  signer did not come back for round 2: the app gives its final signature whenever it is opened (after the full
  review and the final-body check).
- The ML-DSA-87 and secp256k1 keys sit on the phone, encrypted with a passphrase. A phone that is unlocked and
  infected can still be used to sign.
- The public testnet node can be slow or offline. Then the phone cannot check, and it will not sign.

## Sealed proposals (QoreSeal)

A proposal can be sealed: encrypted with ML-KEM-1024 (combined with X25519) to every member's key. The relay
then stores scrambled data plus signatures. Only members' phones can read it.

- **Keys come from the chain.** Each member registered an ML-KEM-1024 key on chain (`MsgRegisterKEMKey`) and
  published a recipient card signed with both their classical and ML-DSA-87 keys. Before sealing, the dashboard
  checks each card against the ML-KEM key and the ML-DSA key the chain holds. A relay that hands out a fake card
  is caught. Check it any time with `npx tsx scripts/16-check-seal.mts`.
- **The envelope is bound to its place.** It only opens for this treasury, this transaction number and this
  proposal id. A relay cannot move it to another proposal.
- **Phones do everything the relay used to do.** The relay cannot check signatures it cannot read. So once enough
  post-quantum signatures arrive, the relay freezes which members signed. Each phone builds the final transaction
  itself, checks it, and signs. The last phone sends it to the chain and tells the relay the hash. The relay only
  accepts a hash that is on chain and was sent by this treasury.

What sealing does NOT hide: the treasury address, the transaction number, the proposal id (a hash), who signed
and when, and the size. It hides recipients, amounts, contracts and the note.

- **Signed uploads.** The relay cannot read a sealed proposal, so it cannot check the signatures inside it. Instead
  every signature upload carries the member's ML-DSA-87 signature over `argus-relay-upload-v1 | proposal id |
  SHA-256(envelope) | round | slot | SHA-256(signature)`. The relay checks it against that slot's ML-DSA-87 key
  on chain, and refuses anything else with 403. So an outsider cannot add signatures, and a member's upload cannot
  be reused for other bytes, another slot or another proposal. Code: `uploadAuthBytes` in
  `packages/argus-core/src/seal.ts`, checked in `postSealedSig` in `apps/relay/src/app.ts`. Tested in
  `apps/relay/test/sealed.test.ts` and, against the live chain, `npx tsx scripts/18-signed-uploads.ts`
  (10 of 10 checks, 28 Nov 2026, nothing broadcast).

What is left, said plainly: a real member (or someone holding a member's key) can still upload a signature
that is wrong for the transaction, and stall that proposal. They cannot make a bad transaction pass: every
phone checks every signature (Cross-Check) and the chain checks again. The fix is a new proposal, and the
upload signature shows which member did it. Before this change, anyone who could reach the relay could do
this. The dashboard's own copy of a sealed proposal lives only in the browser that made it.

## Intent Lock and Cross-Check (why the words are no longer the defence)

In Bybit, every signer's screen was fooled the same way. If they had compared 4 words, the words would have matched.
So comparing words by voice cannot be the main defence. Argus now checks automatically:

- **Intent Lock.** A payment is made on the proposer's own phone ("New payment"): the phone builds the transaction
  and writes one sentence from it, for example "Pay 500 QOR to qor1…". Complex actions are built on the dashboard,
  and the proposer's phone shows the sentence for them to confirm. The sentence goes into the memo. The proposer's
  round-1 ML-DSA-87 signature covers the memo with everything else, so the intent is signed by a member and is
  stored on chain for good (memo + the signature in the `PQCMultisigSignature` extension). Every other phone makes
  the sentence again from the decoded bytes and refuses if it differs, and refuses until the proposer has signed.
- **Cross-Check.** Before signing, a phone verifies every post-quantum signature already on the proposal, against
  that member's key on chain, over the exact bytes this phone decoded. One that does not verify means the
  proposal was changed after someone signed it, or the signature is fake: refuse.

Why the memo holds the sentence and not a separate signature: QoreChain allows 256 bytes of memo, and one
ML-DSA-87 signature is 4627 bytes. The proposer's round-1 signature already covers the memo.

What it stops (`scripts/17-intent-lock.ts`, 4 of 4 refused): a dashboard that changes the transaction after the
intent was signed; one that also rewrites the intent and reuses a real signature; an intent "signed" with a
non-member's key; an intent from a member slot that does not exist.

**Its limit, said first:** the intent sentence is written by the proposer's own phone from the bytes. If that phone
is hacked, the intent matches the bad payment, and Intent Lock passes. What still protects you is every other
signer's own phone showing the sentence and the decoded payment, and Cross-Check, which catches any change made
after someone signed. Intent Lock stops a hacked dashboard or relay; it does not stop a hacked proposer phone.

What it does not stop: a proposer who means to pay the wrong person (the intent is honest about a bad idea; the
other members must still agree), and a hacked proposer phone that writes a matching intent for a bad transaction.
The other members' phones still show the sentence, so they must read it. Labels and reasons are the proposer's own
words and are shown as such.

## Trusted lists (Safe X-Ray)

Two lists make the X-Ray quieter on normal transactions. Neither can make an attack look safe.

- **Built-in list** (`packages/argus-core/src/trusted.ts`). Each entry is checked by hand against the project's own
  published address list and Etherscan's verified source, with the date. Only the listed function is accepted.
  A delegatecall into one is CHECK CAREFULLY, never routine, because its code still runs as the Safe. Risk: the
  project behind it is hacked or upgrades its contract. Old versions are not accepted, and a new one must be added
  by hand after checking.
- **The team's own list.** Saved in the browser that runs the X-Ray. A hacked browser can edit it, so it is only
  allowed to soften things a person can check by voice: the "not on your trusted list" notes, and adding or
  swapping in an owner who is on the list (DO NOT SIGN becomes CHECK CAREFULLY). It never softens a delegatecall
  into an unknown contract, a threshold change, removing an owner, or any other admin call.
- Tested: `packages/argus-core/test/trusted.test.ts`. The 4 real hacks stay DO NOT SIGN even when every address in
  them is on the list.

## Team Tamper Alarm (2 Dec)

| Attack | What happens |
|---|---|
| A hacked relay forges an alarm to scare the team or block a payment | Refused. An alarm is signed with the member's ML-DSA-87 key. The relay checks it against the key on chain, and every phone and the dashboard check it again. Without the secret key there is no alarm. |
| A hacked relay hides an alarm (does not serve it) | Possible. The other phones do not see the warning. They still run every check themselves, so a changed payment is still refused. The alarm is a warning, not the defence. |
| An old alarm is copied onto a new payment | Refused. The signature covers the payment's id, the treasury, the chain, the member's slot and the time. The relay also refuses an alarm whose time is more than 15 minutes off. |
| A dishonest member raises a false alarm | Possible: an alarm is that member's signed word. It shows who raised it, and each phone's own checks still decide. |
| Alarm spam fills the relay | One alarm per member per payment; a new one replaces the old. At most 8 reasons of 300 characters. |

## A lost or stolen phone

A 2-of-3 treasury survives one lost phone: the other two can still sign. But it now has no spare, and if the phone
was stolen, its key may be in someone else's hands. So the two remaining members move to a new treasury with a new
member. On QoreChain this is a migration, not a swap: the post-quantum member set is tied to the classical multisig
key, and that key cannot change. Each step is approved by 2 of the old members with ML-DSA-87.

What the thief can still do: nothing alone. One member key is below the threshold, and the chain refuses one
post-quantum signature (code 323, tested). What they can do is race: if they also get a second key before the
move, they control the old treasury. Move quickly.

What carries over: funds, and contracts that use two-step ownership (ArgusVault is `Ownable2Step`, so the new
treasury must accept, and a wrong address cannot take it by mistake). What does not: anything that names the old
address, such as allowances or roles in other contracts. Those must be moved one by one. Done for real on 28 Nov:
README, "Lost phone recovery".

## Judge Mode (DEMO ONLY)

A judge can try Argus alone. Argus Eye makes a test key in their browser, and the relay makes them a new 2-of-3
treasury with two bots as the other members. Code: `packages/argus-core/src/demo.ts`, `apps/relay/src/demo.ts`.

What the bots are: two testnet keys held in the relay Worker's secrets, next to a funder key. They are a stand-in
for the judge's friends. They are not part of real Argus: the real treasury's members are people with phones, and
no server holds any of their keys.

What a bot checks before it signs:
1. Everything a member's phone checks, with the same code (`reviewProposal`): the bytes match the id, the
   treasury and transaction number match the chain, the Intent Lock sentence matches the bytes, every signature
   already given verifies over these bytes (Cross-Check), and QoreChain reads the bytes the same way.
2. Then stricter rules, because nobody watches a bot (`botVerdict`): one plain QOR payment from this treasury, at
   most 0.1 QOR, no CRITICAL or HIGH warning, and proposed by the human member. A bot never signs what a bot
   proposed, so the bots can never move a demo treasury's funds without the judge.

Limits on the server:
- Bots sign only for treasuries the relay made in Judge Mode.
- Funding is tiny: 0.3 QOR to the judge (for one key registration) and 0.4 QOR to the demo treasury.
- At most 3 demo treasuries per visitor address per day, 20 in total per day. One per judge key: asking again
  returns the same one without paying twice. The funder stops below 1 QOR and says so.
- Not sealed: the bots have no encryption keys, so demo proposals are plain.

What the judge's key is: a throwaway testnet key, kept unencrypted in that browser on purpose, so a stranger
does not need a passphrase. The screen says so in a yellow DEMO ONLY line. Real keys are always encrypted (PBKDF2
600,000 rounds, AES-GCM).

"Be the hacker": the judge plays the hacked relay. A bot proposes an honest payment and signs it. The judge picks
a change (none, the recipient, the amount, or the recipient plus a matching intent). The relay stores that version
with the bot's signature, as a hacked relay would serve it, and the judge's phone fetches it fresh and checks it.
The tampering happens on the relay, the checking on the phone. Results, tested live: no change passes every check;
a swapped recipient or amount is caught by Intent Lock and Cross-Check; the sneaky one fools Intent Lock and is
caught by Cross-Check. The other bot runs the same checks with the same results, and never signs (bots only sign
what the human proposed). Nothing here is ever broadcast.

Bots are labelled "Bot: demo stand-in. Real Argus treasuries have no bots." on every screen that lists members.

If the bot keys leaked: an attacker could sign as both bots, so they would control every demo treasury (a few
tenths of a test QOR each) and the funder's test QOR. Nothing else. The bots are not members of the real treasury.

