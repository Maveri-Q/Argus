<img src="docs/img/logo.svg" width="72" alt="Argus logo: an eye">

# Argus

**A post-quantum multisig treasury that signers can't be tricked into signing.**

Each member approves on their own phone with ML-DSA-87. The proposer's phone writes what the transaction does in one
plain sentence and signs it (**Intent Lock**). Every other phone decodes the raw bytes itself, asks QoreChain to read
the same bytes, checks them against that signed sentence, and verifies every earlier signature over those exact
bytes (**Cross-Check**). Any mismatch and the phone refuses. Then 2 of 3 members must agree, and the chain checks
every post-quantum signature.

| Your phone checks a payment, then you sign | Someone changed it after it was written: the phone refuses |
|---|---|
| <img src="docs/img/eye-review.jpg" width="300" alt="Argus Eye: every check passed, hold to sign"> | <img src="docs/img/eye-caught.jpg" width="300" alt="Argus Eye: do not approve, the payment was changed"> |

Two more things that set Argus apart:

- **[Team Tamper Alarm](#team-tamper-alarm-one-phone-warns-the-others).** The phone that catches a changed payment
  warns the other members with an alarm signed by its ML-DSA-87 key. A hacked relay cannot fake one.
  [See a real one](https://argus-dashboard.argus-qday.workers.dev/#/p/9bee5e08cad984b228bf45e6c9f0649fce73002dbcfa72b212e866da989cd50d).
- **[Proof page](https://argus-dashboard.argus-qday.workers.dev/#/proof).** One tap, and your browser downloads
  every transaction the treasury signed from QoreChain and checks every ML-DSA-87 signature itself.

**Used by real people, on their own phones.** A friend set up Argus Eye on their phone, joined a treasury and
signed a real testnet payment ([details](#a-second-real-person-1-dec)). Then two real phones started a new
treasury from a live invite, with no script and no builder key ([details](#start-your-own-treasury-1-dec)).
Every step is a real transaction on chain.

Built for the "Build Before Q-Day" hackathon. Testnet only (`qorechain-diana`). Apache-2.0.

**Live:** [dashboard](https://argus-dashboard.argus-qday.workers.dev) ·
[phone signer (Argus Eye)](https://argus-eye.argus-qday.workers.dev) ·
[Safe X-Ray and Hack Replay](https://argus-dashboard.argus-qday.workers.dev/#/xray) ·
[Proof: check every signature in your browser](https://argus-dashboard.argus-qday.workers.dev/#/proof)

**Watch:** [the demo video, 2 minutes 20](https://youtu.be/RrIrcZz5Cac).
**Try it in a minute, no wallet needed:** open [Argus Eye](https://argus-eye.argus-qday.workers.dev) and tap
**Try it as a judge (demo)** ([what happens](#judge-mode-try-it-alone-in-about-a-minute-demo-only)).

**Judges:** start with [JUDGES.md](JUDGES.md), a 5-minute route. **Check us:** `npm run verify` (38 of 38 PASS).

| | |
|---|---|
| Treasury (2 of 3, ML-DSA-87: alice, dave, carol) | `qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz` |
| First treasury (alice, carol, bob), retired 28 Nov in a lost-phone drill | `qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg` |
| ArgusVault, an EVM contract the treasury owns | `0x9b5a797e9ed298f808e32912ed77516d67b238b7` |
| Every address and transaction | [docs/ADDRESSES.md](docs/ADDRESSES.md) |

alice, bob, carol and dave are test members. Their keys live on the builder's laptop. The friend's phone, the
two-phone treasury and Judge Mode use keys made on separate devices.

## The problem

The three biggest multisig thefts had one thing in common: **what the signers saw was not what they signed.**
All three used Safe, the most used multisig wallet on Ethereum.

- **Bybit, Feb 2025, $1.43B.** The Safe website the signers used had been tampered with. It showed a normal
  transfer. The signers approved a `delegatecall` that handed the wallet to the attacker.
- **WazirX, Jul 2024, $235M.** The screen showed a normal USDT transfer. The signed data replaced the wallet's code.
- **Radiant Capital, Oct 2024, over $53M.** Malware on three developers' laptops showed normal transactions in the
  Safe app. The hardware wallets signed `transferOwnership` of the lending pools to the attacker.

Figures from rekt.news ([Bybit](https://rekt.news/bybit-rekt), [WazirX](https://rekt.news/wazirx-rekt),
[Radiant](https://rekt.news/radiant-capital-rekt2)). The real transactions are in [`fixtures/hacks/`](fixtures/hacks).

The signers' devices could not show them what the transaction really did, so they approved what they could not
read. And every one of those signer keys is ECDSA, which a large enough quantum computer can break.

## How Argus works

In plain words:

1. **A member proposes a payment.** On the dashboard or on their own phone. The dashboard and the relay hold no keys.
2. **Each member's phone reads the raw bytes itself.** It checks them against the sentence the proposer's phone
   signed ("Pay 500 QOR to qor1…").
3. **The phone asks QoreChain to read the same bytes.** They must match, or the phone refuses.
4. **The phone checks everyone who signed before.** Every earlier ML-DSA-87 signature must be over these exact bytes.
5. **2 of 3 members sign with ML-DSA-87.** QoreChain checks every post-quantum signature, then the payment goes through.

```mermaid
sequenceDiagram
    participant D as Dashboard (no keys)
    participant R as Relay (public data only)
    participant P as Members' phones (hold the keys)
    participant Q as QoreChain
    D->>R: 1. Proposed payment (unsigned bytes)
    R->>P: The bytes, nothing trusted
    P->>P: 2. Decode the bytes, check the signed sentence
    P->>Q: 3. Read the same bytes
    Q-->>P: Must match
    P->>P: 4. Verify every earlier signature
    P->>R: 5. ML-DSA-87 signature (round 1)
    P->>R: Classical signature over the final body (round 2)
    D->>Q: Send the transaction
    Q->>Q: Checks 2 of 3 ML-DSA-87 and 2 of 3 classical
```

<details>
<summary>The full detail (who does what, step by step)</summary>

```
 Dashboard (laptop)            Relay (Cloudflare)              Members' phones (Argus Eye)          QoreChain
 holds no keys                 stores public data only         hold the keys
 ─────────────────             ───────────────────────         ───────────────────────────          ─────────
 1. builds the unsigned tx ──► stores it ───────────────────► 2. decode the bytes on the phone
    (or the proposer's phone                                       and check them against the
    builds a payment itself)                                       proposer's signed intent
    shows a QR code                                              3. ask the chain to read the  ◄────► Textual sign doc
                                                                    same bytes; must match
                                                                 4. Cross-Check: verify every earlier
                                                                    ML-DSA-87 signature over these bytes
                               ◄── ML-DSA-87 signature ─────── 5. round 1: sign with ML-DSA-87
                               builds the final body
                               ◄── secp256k1 signature ─────── 6. round 2: check the final body is
                                                                    the approved one + signatures,
                                                                    then sign it
 7. sends the tx ─────────────────────────────────────────────────────────────────────────────────► checks 2 of 3
                                                                                                      ML-DSA-87 + 2 of 3
                                                                                                      secp256k1
```

For a sealed proposal, step 7 is done by the last phone to sign, because only phones can read it.

</details>

- **No trust in the dashboard or relay.** The phone works from the raw bytes and the chain's own reading.
- **Intent Lock.** Payments are made on the proposer's phone: pick a contact, type an amount, and the phone writes
  the sentence ("Pay 500 QOR to qor1…") from the transaction it built. Nobody types it. It goes into the memo, and
  the proposer's ML-DSA-87 signature covers it, so it is on chain for good. Every other phone refuses unless the
  bytes do exactly what the sentence says. (QoreChain allows 256 bytes of memo, so the memo holds the sentence and
  the proposer's round-1 signature is what signs it.)
- **Cross-Check.** Before a member signs, their phone verifies every earlier post-quantum signature against that
  member's key on chain, over the exact bytes this phone decoded: "alice signed exactly these bytes. Verified."
  In Bybit, every signer's screen was fooled the same way, so comparing words by voice would not have helped.
  These checks are automatic. The 4 check words (4 words every phone shows for the same payment, for members to
  compare out loud) remain as an optional extra.
- **Post-quantum on chain.** The treasury has a registered member set: 3 ML-DSA-87 keys, threshold 2
  (`MsgRegisterPQCMultisig`). Every transaction must carry a `PQCMultisigSignature` with 2 valid ML-DSA-87
  signatures, or the chain refuses it. Holding every classical key is not enough (attack 2, code 325).
- **Two rounds, because of how QoreChain multisig works.** Round 1: each member signs QoreChain's
  `MultisigSignBytes` with ML-DSA-87. Round 2: the chain also needs a classical 2-of-3 signature over the final
  body. The phone only signs round 2 if the final body is the approved body plus the multisig extension, with
  every signature in it verified.
- **Danger is spelled out.** Member changes, ownership transfers, upgrades, unknown messages and calls Argus
  cannot read are flagged CRITICAL in plain words. The member must type "I understand the risk" before signing.
- **Owns EVM contracts.** The treasury owns ArgusVault through `MsgCrossVMCall`. An admin call on the EVM side
  needs the same 2-of-3 ML-DSA-87 approval. This is the Radiant setup, a multisig owning admin keys, made
  quantum-safe.
- **Sealed proposals.** Proposals can be encrypted to every member's ML-KEM-1024 key, so the relay stores only
  scrambled data ([below](#sealed-proposals-qoreseal)).

Byte formats are checked against QoreChain's own Go code: [`test-vectors/`](test-vectors) holds 19 vectors made by
`qorechain-core`'s `x/pqc/types`, and the TypeScript must match every byte.

The dashboard: the treasury, its members' post-quantum keys, and a new proposal. Every number is read from the chain.

<img src="docs/img/dashboard.jpg" alt="Argus dashboard: treasury balance, members and new proposal form">

## Attack lab: what we tried to break

| # | Attack | Result | Run |
|---|---|---|---|
| 1 | A hacked dashboard swaps the recipient | Caught 3 of 3 ways: different check words, the chain reads it differently, round 2 refuses a swapped body | `npm run attack:tamper` |
| 2 | Q-Day: the attacker has all 3 classical keys | Refused on chain, code 325 | `npm run attack:qday` (needs member keys) |
| 3 | Only 1 of 2 post-quantum signatures | Refused on chain, code 323 | `npm run attack:threshold` (needs member keys) |
| 4 | Replay an old approved transaction | Refused: sequence mismatch | `npm run attack:replay` |
| 5 | Swap a member with classical keys, then with 1 of 2 PQ signatures | Both refused (325, 323). Member set unchanged | `npm run attack:member-swap` (needs member keys) |
| 6 | Replay the real Bybit, WazirX and Radiant transactions | DO NOT SIGN for 4 of 4 | `npm run attack:hacks` |
| 7 | A hacked dashboard changes the transaction after the intent was signed (with and without reusing a real signature) | Refused both ways: intent mismatch; Cross-Check | `npx tsx scripts/17-intent-lock.ts` (needs member keys) |
| 8 | An intent "signed" by someone who is not a member, or by member 4 of 3 | Refused both ways | same |

Hashes of the refused transactions: [docs/ADDRESSES.md](docs/ADDRESSES.md#refused-attempts-attack-lab).
`npm run verify` checks they are in no block.

## Safe X-Ray: tested on real attacks and on real normal transactions

The X-Ray reads an Ethereum Safe transaction the way a careful signer should. The rules are fixed code
(`packages/argus-core/src/safe-xray.ts`), the same ones the Argus phone uses. No AI decides anything.

It gives one of four answers:

| Answer | Meaning |
|---|---|
| **DO NOT SIGN: looks like an attack** | For example a delegatecall into an unknown contract, a takeover of another contract, or a drop to 1 signer |
| **REVIEW: changes who controls the wallet** | Adds, swaps or removes a Safe owner, or changes the threshold. Teams do this on purpose; attackers who took over do it too. Same friction as DO NOT SIGN (on the phone: type the phrase), different name |
| **CHECK CAREFULLY** | Unusual: an unknown function, an unlimited approval, a known automation contract |
| **LOOKS ROUTINE** | Nothing found |

<img src="docs/img/xray-hacks.jpg" alt="Hack Replay: Bybit and WazirX transactions get DO NOT SIGN">

### Real attacks: 4 of 4 get DO NOT SIGN

Bytes fetched from mainnet nodes by `scripts/fetch-hack-fixtures.mts` into `fixtures/hacks/`. Run `npm run attack:hacks`.

| Hack | What signers saw | What they signed | Argus |
|---|---|---|---|
| [Bybit](https://etherscan.io/tx/0x46deef0f52e3a983b67abf4714448a41dd7ffd6d32d32da69d62081c68ad7882), $1.43B | A normal transfer | DELEGATECALL into an unknown contract | DO NOT SIGN |
| [WazirX](https://etherscan.io/tx/0x48164d3adbab78c2cb9876f6e17f88e321097fcd14cadd57556866e4ef3e185d), $235M | A normal USDT transfer | DELEGATECALL into an unknown contract | DO NOT SIGN |
| [Radiant, Arbitrum](https://arbiscan.io/tx/0x7856552db409fe51e17339ab1e0e1ce9c85d68bf0f4de4c110fc4e372ea02fb1), over $53M (all chains) | Normal data in the Safe app | `transferOwnership` to the attacker's contract | DO NOT SIGN |
| [Radiant, BSC](https://bscscan.com/tx/0xd97b93f633aee356d992b49193e60a571b8c466bf46aaf072368f975dc11841c) | Same | Same | DO NOT SIGN |

Loss figures: rekt.news ([Bybit](https://rekt.news/bybit-rekt), [WazirX](https://rekt.news/wazirx-rekt), [Radiant](https://rekt.news/radiant-capital-rekt2)).

**Why only 4.** We add a hack only if it was a multisig where signers approved something other than what they saw,
and we can fetch the exact signed bytes from the chain. Checked on 28 Nov and not added:
- UXLINK (Sep 2025): the sources disagree on the cause, and several point to a leaked signer key, not blind signing.
- Drift (Apr 2026): blind signing, but on a Solana multisig. The X-Ray reads Ethereum Safe transactions only.
- Ronin, Harmony, Orbit Chain: stolen keys. The thieves signed what they meant to sign. No checker stops that, so
  listing them here would be a false claim.

### Real normal transactions: false alarms

Normal Safes use DELEGATECALL all the time, through Safe's own MultiSend library. A checker that stops every
delegatecall would be ignored. So Argus:

- recognises Safe's official libraries by address (MultiSend, MultiSendCallOnly, SignMessageLib, CreateCall,
  SafeMigration, SafeToL2Migration; v1.1.1 to v1.5.0), taken from
  [safe-global/safe-deployments](https://github.com/safe-global/safe-deployments) by `scripts/fetch-safe-libs.mts`.
  Safe deploys them with CREATE2, so the address fixes the code;
- unpacks a MultiSend batch and judges each call inside on its own;
- knows a short built-in list of automation contracts, each checked against the project's own published address
  list and Etherscan's verified source (today: DeFi Saver's RecipeExecutor v1.0.7, only its `executeRecipe`
  function; see `packages/argus-core/src/trusted.ts`). A delegatecall into one is CHECK CAREFULLY, never routine;
- still stops a delegatecall into anything else, because that is exactly how Bybit and WazirX were drained.

**Your team's trusted list.** On the X-Ray page, the team adds its own addresses once: their wallets, the people
they pay, the contracts they use. Payments to these lose the "not on your trusted list" note. Adding or swapping
in an owner who is on the list becomes CHECK CAREFULLY instead of REVIEW. The list never softens a
delegatecall into an unknown contract or a threshold change.

We took **51 real, successful Safe transactions from Ethereum mainnet, from 38 different Safes**, with no hand-picking
(`scripts/fetch-normal-safe-txs.mts` → `fixtures/normal-safe-txs.json`, every entry has an Etherscan link):
the 45 most recent `execTransaction` calls in blocks 26,508,573 to 26,508,620 (27 Nov 2026), plus the 6 newest owner
or threshold changes, found through Safe's own events because they are rare. Run `npx tsx scripts/xray-false-alarms.mts`.

| Kind | Count | DO NOT SIGN |
|---|---|---|
| MultiSend batches | 24 | 0 |
| Token transfers | 10 | 0 |
| Other contract calls | 6 | 0 |
| ETH transfers | 3 | 0 |
| Safe upgrade via official SafeMigration | 1 | 0 |
| Delegatecall into DeFi Saver's RecipeExecutor (built-in list) | 1 | 0 (was 1) |
| Owner or threshold changes (4 direct, 2 in a batch) | 6 | 0 (REVIEW: 6) |

**Results, re-run on 28 Nov 2026:**

| Run | DO NOT SIGN | REVIEW | CHECK CAREFULLY | LOOKS ROUTINE |
|---|---|---|---|---|
| Before the trusted lists (owner changes were DO NOT SIGN) | 7 | | 44 | 0 |
| Built-in list only, owner changes still DO NOT SIGN | 6 | | 45 | 0 |
| **Now: built-in list, owner changes named REVIEW** | **0** | 6 | 45 | 0 |
| Best case: every address in each transaction on the team's list | 0 | 0 | 30 | 21 |
| The 4 real hacks, best case (every address in them trusted) | **4 of 4** | 0 | 0 | 0 |

So: 0 of 51 normal transactions looked like an attack. 6 of 51 changed who controls the wallet and asked for a
careful review. No rule was loosened for this: the 6 still need the same typed confirmation on the phone. Only the
name changed, from "looks like an attack" to "changes who controls the wallet", because that is what they are.

- **Built-in list only.** The one false alarm is gone: a [delegatecall](https://etherscan.io/tx/0x0f5448a62552db4dec826a29358994e0839db6438c1cd786e7b428dee5a05a30)
  into DeFi Saver's RecipeExecutor. It is now CHECK CAREFULLY, because its code still runs as the Safe and Argus
  does not read DeFi Saver's recipes. The 6 left are owner changes (`addOwnerWithThreshold`, `swapOwner`). They are now
  REVIEW, not DO NOT SIGN, unless they leave one signer in control or run inside the Safe through a delegatecall.
- **Best case.** This row is not measured from real teams. We put every address in each transaction on the list,
  as if the team had added its payees, contracts and new owners at setup. It shows the most the list can do. The 6
  owner changes become CHECK CAREFULLY. Of the 30 still CHECK CAREFULLY, 22 call a function Argus cannot read (it
  only knows common token and admin functions), 5 give unlimited token approvals, 6 change owners, 1 upgrades the
  Safe, 1 is the DeFi Saver call, and 1 sets a gas refund. Some have more than one reason.
- **The hacks.** Even with every address in them trusted, all 4 are still DO NOT SIGN. Bybit and WazirX are
  delegatecalls into an unknown contract; Radiant hands another contract (the lending pool) to the attacker. No
  list softens either.

**What the check changed.** The first run stopped 8 of 51 and found a gap:
- 5 batches (from 5 different Safes) gave unlimited token approvals. Argus called that DO NOT SIGN. Unlimited
  approvals are common and were not how any of these hacks worked, so they are now HIGH ("check carefully"), with a
  note to prefer the exact amount. The same change applies to Argus's own treasury rules.
- 4 owner swaps (`swapOwner`) only got "unknown function". Argus did not know this Safe admin function and was too
  easy on an owner change. It is now an admin call (CRITICAL), as is `disableModule`.

Limits: one sample, one chain, one day. Argus judges the bytes; it does not know whether a contract's code is safe.

## Judge Mode: try it alone in about a minute (DEMO ONLY)

Open [Argus Eye](https://argus-eye.argus-qday.workers.dev) and tap **Try it as a judge (demo)**. Your browser makes
a test key. You get a new 2-of-3 treasury on testnet: you and two bots. Then:

1. **Send a test payment.** You propose 0.01 QOR. Your phone writes the intent from the bytes, you sign with
   ML-DSA-87, a bot checks everything a phone checks and signs, and it goes on chain.
2. **Be the hacker.** A bot proposes a payment and signs it. You play a hacked relay and pick what to change: the
   recipient, the amount, or the recipient *and* the intent sentence (the sneaky one). Or change nothing, as a
   control. The relay serves your version and your phone fetches it fresh and checks it. It says which check caught
   it: Intent Lock and Cross-Check for a plain swap, Cross-Check alone for the sneaky one, and nothing at all for the
   control, because nothing was changed. You did the tampering, so it is not staged. When your phone refuses, it
   also raises the [Team Tamper Alarm](#team-tamper-alarm-one-phone-warns-the-others): open the dashboard link it
   shows and the payment has a red banner.

Bots are labelled on every screen where members are listed: "Bot: demo stand-in. Real Argus treasuries have no
bots." They run the same checks as a phone, then stricter rules: one small payment, proposed by you. If Judge Mode
is paused (daily limit or low test QOR) or anything fails, the screen points to Hack Replay instead. Limits and what
could go wrong: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md#judge-mode-demo-only). Tested live on 28 Nov: against
the deployed relay, a new key to a confirmed payment in 21.8 seconds (`npx tsx scripts/21-judge-mode.ts run
https://argus-relay.argus-qday.workers.dev`); and clicked through on the public Argus Eye as a stranger, payment
confirmed 65 seconds after the first click. Transactions in [docs/ADDRESSES.md](docs/ADDRESSES.md).

| Your demo treasury | A payment on chain, 2 of 3 post-quantum signatures |
|---|---|
| <img src="docs/img/eye-judge-home.jpg" width="300" alt="Judge Mode: your demo treasury with two bots"> | <img src="docs/img/eye-sent.jpg" width="300" alt="Judge Mode: sent, on chain"> |

## Team Tamper Alarm: one phone warns the others

When a phone refuses a payment because it was changed, it does not stay quiet. It signs a short alarm report with
the member's ML-DSA-87 key: which payment, which member, and what the phone found. The relay takes the alarm only
after checking that signature against the member's key on chain. Then:

- every other member's phone shows a red banner when they open that payment, and
- the dashboard shows it too, in the list and on the payment's page.

Both check the alarm's signature again themselves, against the keys on chain. They never take the relay's word.

**What it proves, and its limit.** A hacked relay cannot forge an alarm: it would need a member's post-quantum
secret key. A hacked relay *can* hide an alarm by not serving it. That never makes a phone sign a changed payment,
because each phone still runs every check itself. The alarm is an early warning for the team, not the defence.
Only changes count as alarms (Intent Lock, Cross-Check, the chain check, a changed id, a shared key). An ordinary
refusal, like an old payment whose transaction number has passed, does not raise one.

Code: [`alarm.ts`](packages/argus-core/src/alarm.ts), the relay route `POST /proposals/:id/alarms`
([`app.ts`](apps/relay/src/app.ts)), 13 tests. Tested live on 2 Dec on the public Argus Eye in Judge Mode
([ADDRESSES](docs/ADDRESSES.md)). The alarm from that test, checked by the dashboard:
[open it](https://argus-dashboard.argus-qday.workers.dev/#/p/9bee5e08cad984b228bf45e6c9f0649fce73002dbcfa72b212e866da989cd50d).
To make your own, use Judge Mode: **Be the hacker**, pick a change, then tap **See the alarm on the dashboard**.

## Proof page: check every signature in your browser

Open [Proof](https://argus-dashboard.argus-qday.workers.dev/#/proof) and tap **Check every signature**. Your
browser asks QoreChain for every transaction the treasury ever signed, then rebuilds the exact bytes the members
signed and verifies each ML-DSA-87 signature itself. The data comes from QoreChain's public node, not from an
Argus server, and there is no list from us: the chain tags each transaction with the treasury's address and number,
and the page asks for every number in turn.

Result on 2 Dec: current treasury 4 of 4 signatures in about 4 seconds; first treasury 16 of 16. Where a payment
carries an Intent Lock sentence, the page also checks that the bytes do what it says and that its writer signed.
It is the same check as `npm run verify`, in the browser. Code: [`proof.ts`](packages/argus-core/src/proof.ts),
tested on a real transaction saved from the chain.

## Lost phone recovery (a drill with real transactions, 28 Nov)

We pretended bob "lost his phone". alice and carol replaced him with dave and carried on. bob's key was never used.

Why not just swap bob out? On QoreChain the post-quantum member set is tied to the treasury's classical multisig
key: member i of the PQ set must be classical member i's own account (`x/pqc/types/multisig.go`, error 328). And an
account's multisig key cannot change. So Argus recovers by moving to a new treasury, approved by 2 of the old members:

| Step | Who signs | Transaction |
|---|---|---|
| dave joins: registers his ML-DSA-87 key (proof of possession) and ML-KEM-1024 key, publishes his card (Argus Eye "Join a treasury" code) | dave | [22E642BF…](https://explore.qore.network/tx/22E642BF1610E4642E92FB25FD23C40ADA0F53C9D6828A6E7345B27D0173027A), [133AF50A…](https://explore.qore.network/tx/133AF50AA2FAACC701BA7621BB22532D81203C67000F20EDAB1FC83719608944) |
| 1. Old treasury starts handing the vault to the new one (`transferOwnership`, Ownable2Step) | alice + carol, ML-DSA-87 | [10DBDAA6…](https://explore.qore.network/tx/10DBDAA6C7327E8743648DBC48398E4AD9599759E89A251B55CDF6D9B2C8FEEC) |
| 2. Old treasury sends its 27.74 QOR to the new one (Intent Lock memo) | alice + carol, ML-DSA-87 | [B3F2A0B3…](https://explore.qore.network/tx/B3F2A0B3A6B04ABF05323E8C5071B9CF4A40E379733C07A2806D16696B8D6B6E) |
| 3. New treasury registers its member set: alice, dave, carol | carol + dave (classical bootstrap, as the chain requires) | [B60A4E6B…](https://explore.qore.network/tx/B60A4E6B76183C78806C93285184BA127AD9992E5E1047AFDBF24C4000A50F14) |
| 4. New treasury accepts the vault (`acceptOwnership`) | carol + dave, ML-DSA-87 | [7AFA5C4E…](https://explore.qore.network/tx/7AFA5C4E328EBE394F2264529FAEF5686E548FB3B8E7ABD76E6A6A913E8D7E78) |
| 5. First normal payment from the new treasury | dave + carol, ML-DSA-87 | [DA1B0692…](https://explore.qore.network/tx/DA1B069237DE00524D8D67FCE60B457C726FA74D35589FEEEC24A5DAD59C3695) |

Run it: `npx tsx scripts/19-join.ts dave`, then `npx tsx scripts/20-recover-lost-phone.ts` (each step is skipped
once done). `npm run verify` checks all of it again from the raw bytes, including that bob is not in the new set.
The old treasury keeps 0.5 QOR and its full history. A new member who uses a phone does the "join" part in Argus
Eye: **Join a treasury** registers both keys and the card from the browser (tested 28 Nov, transactions in
[docs/ADDRESSES.md](docs/ADDRESSES.md)).

## What "post-quantum" covers here, exactly

| Transaction | Signatures the chain checks | Quantum-safe? |
|---|---|---|
| Treasury payments and contract calls | 2 of 3 ML-DSA-87 **and** 2 of 3 secp256k1 | Yes. An attacker with every classical key is refused (code 325, attack lab 2) |
| A member's own account, after their ML-DSA-87 key is registered | ML-DSA-87 and secp256k1 (hybrid) | Yes |
| Registering a member's ML-DSA-87 key (the first step of joining) | secp256k1 only, plus a proof of possession of the new key | No. The chain requires this bootstrap. Do it early, before quantum computers exist |
| Registering the treasury's member set (once, at setup) | secp256k1 multisig only | No, same reason |

Classical public keys are visible on chain, as on every Cosmos chain. That is why the post-quantum signatures are
required, not optional: once the member set is registered, the classical keys alone move nothing.

## Signed releases: check that the app is the code on GitHub

Bybit was robbed through a hacked web app. Argus Eye is a web app too, so each release is checkable:
`releases/eye.json` and `releases/dashboard.json` list the SHA-256 of every file the site serves, name the commit
they were built from, and carry an ML-DSA-87 signature by the Argus release key (`releases/release-key.json`).

```
npx tsx scripts/release.mts check
```

checks, for each app: the signature verifies; a fresh build from your checkout gives the same files (the build is
reproducible: two builds give the same bytes); the live site serves exactly those files. Without the script:
`cd apps/eye/dist && find . -type f | LC_ALL=C sort | xargs sha256sum --text | sha256sum` gives the root hash in the
release file (`--text` matters on Windows, where `sha256sum` otherwise puts a `*` before each path).

What this does not do: stop a browser from loading a bad build. A browser has no way to refuse a page that fails
such a check. So it is a check anyone can run, not a lock. The release key
is trusted on first use: the copy in this repo at submission time is the one to trust.

## Sealed proposals (QoreSeal)

Tick "Seal it" when making a proposal. It is encrypted with ML-KEM-1024 to every member's key, so the relay only
stores scrambled data. Each member's key is checked against the chain before sealing. Only the phones can read it,
check it and sign. The last phone sends it. What sealing hides and what it does not:
[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md#sealed-proposals-qoreseal). Check the keys: `npx tsx scripts/16-check-seal.mts`.

The relay cannot read a sealed proposal, so every signature upload is itself signed: the member's ML-DSA-87 key
signs the proposal id, a hash of the scrambled data, the round, the member number and a hash of the signature.
The relay checks that against the member's key on chain and refuses anyone else. Live-chain test:
`npx tsx scripts/18-signed-uploads.ts` (10 of 10, nothing sent).

## A second real person (1 Dec)

Until 1 Dec every key belonged to one builder. Then a friend set up Argus Eye on their own phone, from the
public link, with a key only that phone holds. We never saw it.

| Step | Who | Transaction |
|---|---|---|
| The friend's phone joins: ML-DSA-87 key, ML-KEM-1024 key, card ("Join a treasury") | the friend, on their phone | on their address, `qor18ryjek2cyxr378k4zykgv7paap9ym6u5r4zlwt` |
| A new 2-of-3 treasury (alice, the friend, carol) registers its member set | alice + carol (classical bootstrap) | [F7D801E2…](https://explore.qore.network/tx/F7D801E289D71B1DCEEEF732236D2EEA590D2F5B0BBCFB392E3C9C91CE1259FB) |
| It pays the friend 0.1 QOR. The friend proposed it and checked it on their phone; alice checked it too | the friend + alice, ML-DSA-87 | [2BAE8FF0…](https://explore.qore.network/tx/2BAE8FF0C6B449C4360523D6615D8C0A5109BB8B91B8B1AC6B2A94DEF4B34AE8) |

<img src="docs/img/payment.jpg" alt="The friend's payment on the dashboard: 2 of 2 signatures, on chain">

Two people, two devices, each checking the payment for themselves before signing. alice still signs from the
builder's laptop (`scripts/22-friend-treasury.ts`), running the same review code as the phone.

## Start your own treasury (1 Dec)

No script, and no one sends anyone their address.

1. The organiser opens **New treasury** on the dashboard and makes an invite link.
2. Each member opens the link in Argus Eye and taps **Add me**. The phone signs with its ML-DSA-87 key, and the
   relay checks that against the chain. No one can add a stranger, or add someone in their name.
3. The organiser closes the list and picks how many signatures a payment needs.
4. On a member's phone: **Send 0.50 QOR** gives the new address its first QOR. **Start the setup** builds one
   transaction that registers every member's post-quantum key. Every phone rebuilds the treasury address from the
   members' keys on chain before it signs, and checks the keys are the members' own. The last signature sends it.

| The invite: members add themselves | Done: set up on chain |
|---|---|
| <img src="docs/img/new-treasury-invite.jpg" alt="New treasury: two members joined, close the list"> | <img src="docs/img/new-treasury-done.jpg" alt="New treasury: first QOR and setup done"> |

After that, every payment needs post-quantum signatures, like the treasuries above. The rules are in
[`packages/argus-core/src/setup.ts`](packages/argus-core/src/setup.ts), with 10 core tests and 6 relay tests.

Tested live on 1 Dec: an invite made on the dashboard, alice and dave added themselves, alice funded and started
the setup, both signed ([9EA75B09…](https://explore.qore.network/tx/9EA75B0966411231551601CF51A12F9C3EC53F2155CE05E251B770F9CE5A7460),
code 0). New 2-of-2 treasury: `qor1n5esqg9zg3feex0muyfcyz3wp93xhghu8yvd5v`. alice and dave are test keys on the
builder's laptop, so `scripts/23-new-treasury.ts` stood in for their phones. It calls the same functions Argus Eye does.

Then with two real phones, the same day: Maverick made an invite on the live dashboard. His phone and his friend's
phone each tapped "Add me". His phone sent the first 0.5 QOR ([67A59520…](https://explore.qore.network/tx/67A5952024A5CCE686DE0C00D7036CF296828FF3C8C1045E50611FC97B582263))
and started the setup, and both phones signed it ([ADC39746…](https://explore.qore.network/tx/ADC397465A5AFF35634F71541A66338B87A450AC505B8ACE800261B449F16A82),
block 11,076,284, code 0). New 2-of-2 treasury `qor10h89wlvrqt32r40scrf0sshzvukurpfwq3qhs7`. No script and no
builder key touched it.

## Proof

- `npm run verify`: 38 read-only checks against the live chain. It verifies every ML-DSA-87 signature in every
  treasury transaction again, from the raw bytes on chain. The [Proof page](https://argus-dashboard.argus-qday.workers.dev/#/proof)
  does the same in your browser.
- `pnpm test`: 213 TypeScript tests (25 of them from the second review). `npm run test:contracts`: 20 Foundry tests, including 6 invariants.
- [docs/AUDIT.md](docs/AUDIT.md): Slither (0 findings), Foundry, a QoreScan CBOM, dependency advisories, a
  self-review checklist and known limits.
- A second review by 4 fresh AI agents, scored with 3 bugs we hid in their copy: **they found 3 of 3**, plus 12
  real problems. 11 are fixed, each with a test; one is a stated limit. It is not a human audit.
  [docs/AUDIT.md, section 8](docs/AUDIT.md#8-second-review-4-ai-reviewers-scored-with-hidden-bugs-29-nov-2026).
- The QoreChain team answered 5 questions on how their PQC multisig is meant to work. All 5 match what Argus
  does; one detail showed a small gap, now fixed. [docs/AUDIT.md, section 9](docs/AUDIT.md#9-checked-against-the-qorechain-teams-answers-30-nov-2026).
- [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md): what each defence stops and what it does not.

## Run it yourself

Needs Node 20+ and pnpm (we used 12). Windows, macOS or Linux.

```
git clone https://github.com/Maveri-Q/Argus && cd Argus
pnpm install
npm run verify          # read-only checks against the live testnet
pnpm test               # unit tests and Go byte vectors
```

Run the apps locally (each in its own terminal):

```
pnpm --filter @argus/relay dev        # relay on http://localhost:8787
pnpm --filter @argus/dashboard dev    # dashboard on http://localhost:5174
pnpm --filter @argus/eye dev          # phone app on http://localhost:5173
```

Make your own treasury (spends testnet QOR from the [faucet](https://dashboard.qorechain.io/faucet)):
`npm run keys` makes 3 member keys in `secrets/` (never committed), then `npm run fund`, `npm run register-keys`
and `npm run register-set`. The scripts in [`scripts/`](scripts) are numbered in the order we ran them.

Contract tests need [Foundry](https://getfoundry.sh): `npm run test:contracts`.

## Repo map

```
packages/argus-core   multisig bytes, proposals, decoder, chain check, risk rules, X-Ray, sealing, alarms, proof (the library)
apps/eye              phone signer (React PWA). Holds the keys
apps/dashboard        treasury view, proposals, X-Ray, Proof page (React). Holds no keys
apps/relay            stores proposals and signatures (Hono on a Cloudflare Worker + Durable Object)
contracts             ArgusVault (Solidity, Foundry tests and invariants)
scripts               setup, attack lab, verify, fixture fetchers
fixtures              real hack and normal Safe transactions from mainnet, chain responses
test-vectors          byte vectors made by QoreChain's Go code
docs                  addresses, threat model, audit
```

## QoreChain kits used

All are real dependencies in `package.json`.

| Kit | What Argus uses it for |
|---|---|
| `@qorechain/sdk` 0.14.0 | Key derivation (classical + ML-DSA-87 from one phrase), ML-DSA-87 sign and verify, `MsgCrossVMCall` encoding, chain registry |
| `@qorechain/pqc` 0.2.3 | ML-DSA-87 and ML-KEM-1024. Argus reaches it through `@qorechain/sdk`, `qoreseal` and `qoresign` |
| `@qorechain/qoreseal` 0.1.0 | Sealed proposals: ML-KEM-1024 + X25519 envelopes, recipient cards, seal keys |
| `@qorechain/qoresign` 0.1.0 | Checking members' cards against their key status on chain |
| `@qorechain/evm` 0.14.0 | Deploying ArgusVault and the EVM window for the deployer |
| `@qorechain/qore-cli` 0.1.1 | `npm run verify`: feature switches, members' key status, the vault owner read |
| `@qorechain/qorescan` 0.1.0 | The CBOM in [`docs/audit/`](docs/audit) |

QoreChain chain features used: PQ multisig member sets (`MsgRegisterPQCMultisig`, `PQCMultisigSignature`),
ML-DSA-87 key registration with proof of possession, the ML-KEM key registry (`MsgRegisterKEMKey`), cross-VM calls
(`MsgCrossVMCall`), and the textual sign-doc query the phones use as a second opinion.

Reference code we read and learned from (not copied): [qorechain-core](https://github.com/qorechain/qorechain-core)
(`x/pqc` multisig rules, which also generate our test vectors), [qorechain-sdk](https://github.com/qorechain/qorechain-sdk),
[build-before-qday](https://github.com/qorechain/build-before-qday) workshops (QoreSeal, the two-stage audit).
No template or scaffold was used.

## Open-source credits

| Library | License | Used for |
|---|---|---|
| [CosmJS](https://github.com/cosmos/cosmjs) (`@cosmjs/*`) | Apache-2.0 | Amino and protobuf signing types, secp256k1, encoding |
| [cosmjs-types](https://github.com/confio/cosmjs-types) | Apache-2.0 | Cosmos SDK protobuf types |
| [@bufbuild/protobuf](https://github.com/bufbuild/protobuf-es) | Apache-2.0 | Encoding QoreChain's multisig messages |
| [viem](https://github.com/wevm/viem) | MIT | EVM calls, ABI decoding for the X-Ray |
| [@noble/hashes](https://github.com/paulmillr/noble-hashes), [@scure/bip39](https://github.com/paulmillr/scure-bip39) | MIT | SHA-256; the word list for the check words |
| [OpenZeppelin Contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) 5.4.0 | MIT | `Ownable2Step`, `SafeERC20` in ArgusVault |
| [forge-std](https://github.com/foundry-rs/forge-std) | MIT / Apache-2.0 | Contract tests |
| [Hono](https://github.com/honojs/hono) | MIT | The relay |
| [React](https://github.com/facebook/react), [Vite](https://github.com/vitejs/vite) | MIT | The two apps |
| [qrcode](https://github.com/soldair/node-qrcode) | MIT | QR codes on the dashboard |
| [Vitest](https://github.com/vitest-dev/vitest), [tsx](https://github.com/privatenumber/tsx), [TypeScript](https://github.com/microsoft/TypeScript) | MIT / Apache-2.0 | Tests and scripts |
| [solc-js](https://github.com/ethereum/solc-js) | MIT | Compiling the contract |
| [Wrangler](https://github.com/cloudflare/workers-sdk) | MIT / Apache-2.0 | Deploying to Cloudflare |
| [safe-deployments](https://github.com/safe-global/safe-deployments) | LGPL-3.0 | Data only: official Safe library addresses, fetched by `scripts/fetch-safe-libs.mts` |

Tools used outside the code: [Foundry](https://github.com/foundry-rs/foundry),
[Slither](https://github.com/crytic/slither) (AGPL-3.0, run separately, not bundled).

## Thanks

Thank you to the QoreChain team for the testnet, the faucet, the kits and docs, and the workshops. Thank you too
for answering our 5 questions about the post-quantum multisig on Discord. Your answers helped us find and fix a
gap ([AUDIT, section 9](docs/AUDIT.md#9-checked-against-the-qorechain-teams-answers-30-nov-2026)). And thank you
to the friend who tested Argus on their own phone.

## How this was built

Built during the event by Maverick, with Claude Code (Anthropic) writing much of the code under his direction.
What the AI did, what Maverick decided, and every mistake the AI made and how it was caught:
[AI_USAGE.md](AI_USAGE.md).

## License

[Apache-2.0](LICENSE).
