# Judges: Argus in 5 minutes

Argus is a 2-of-3 post-quantum multisig treasury on QoreChain testnet. Each member approves on their phone
with ML-DSA-87. Each phone checks what it signs against the chain's own reading of the bytes. That stops the
trick behind the Bybit, WazirX and Radiant hacks: what signers saw was not what they signed.

No wallet or sign-up is needed for anything below.

## Scoring map: where to find the proof for each criterion

| Criterion | Where to see it |
|---|---|
| **Works as described** (25%) | [Judge Mode](https://argus-eye.argus-qday.workers.dev): your own 2-of-3 treasury in about a minute. [Dashboard](https://argus-dashboard.argus-qday.workers.dev): the live treasury and its history. [Two real phones](README.md#a-second-real-person-1-dec) and a [lost-phone drill](README.md#lost-phone-recovery-a-drill-with-real-transactions-28-nov), all real testnet transactions. |
| **QoreChain tech usage** (25%) | ML-DSA-87 keys on chain (MsgRegisterPQCKeyV2), a registered PQ member set (MsgRegisterPQCMultisig), payments with PQCMultisigSignature, the treasury owning an EVM contract (cross-VM call), and the chain's textual readback of the bytes. List: [README](README.md#qorechain-kits-used). Transactions: [docs/ADDRESSES.md](docs/ADDRESSES.md). |
| **Post-quantum correctness and security** (20%) | Every payment needs 2 of 3 ML-DSA-87 signatures, and the chain checks them. Refused on the live chain: classical keys only, below threshold, member swap ([ADDRESSES](docs/ADDRESSES.md)). [Proof page](https://argus-dashboard.argus-qday.workers.dev/#/proof): one tap and your browser verifies every ML-DSA-87 signature the treasury ever made, from the chain. `npm run verify` does the same in Node. [What PQ covers, and what it does not](README.md#what-post-quantum-covers-here-exactly). [Threat model](docs/THREAT_MODEL.md), [audit](docs/AUDIT.md). |
| **Originality** (15%) | The phone decodes the raw bytes itself and asks the chain to read the same bytes, so a hacked screen or server cannot fool it. [Safe X-Ray](README.md#safe-x-ray-tested-on-real-attacks-and-on-real-normal-transactions): the real Bybit, WazirX and Radiant attacks get DO NOT SIGN, and 0 of 51 normal payments are blocked. [Team Tamper Alarm](README.md#team-tamper-alarm-one-phone-warns-the-others): a phone that catches a change warns the others with a signed ML-DSA-87 report the relay cannot forge. |
| **Clarity, UX and docs** (15%) | This page, the [2-minute video](https://youtu.be/tN61TIVgJt8), plain words on every phone screen, and [signed releases](#is-the-live-app-the-code-in-this-repo) so you can check the live app is this code. |

## 0. Try it as a member (about a minute)

Open [Argus Eye](https://argus-eye.argus-qday.workers.dev) and tap **Try it as a judge (demo)**. You get your own
test treasury with two bots as the other members. Send a test payment. Then **be the hacker**: pick what to
change in a payment a bot signed, and watch your own phone catch it (and pass the one you did not change). Your phone
then warns the team with a signed **Tamper Alarm**: tap "See the alarm on the dashboard" for the red banner. DEMO ONLY, testnet. Details: [README](README.md#judge-mode-try-it-alone-in-about-a-minute-demo-only).

## 1. Look at it live (1 minute)

Open the [dashboard](https://argus-dashboard.argus-qday.workers.dev).

- **Treasury:** 2 of 3 members must sign with ML-DSA-87. This is read from the chain, not from our server.
- **Owned EVM contract:** the treasury owns an EVM contract (ArgusVault). The note on it was last set by a
  sealed proposal, approved on a phone.
- **A lost phone, recovered:** this is the second treasury. On 28 Nov bob "lost his phone", so alice and carol
  moved the funds and the vault to a new treasury with dave. The link under the address opens the first one.
- **Proposals:** the list at the bottom. The one marked "sealed" was encrypted to the members' keys. Open it: the
  dashboard cannot read it, only members' phones can.

## 2. Hack Replay (1 minute)

Click **Safe X-Ray & Hack Replay**. Scroll down.

Each card is a real attack transaction, with its bytes fetched from mainnet. The top line shows what the
signers saw. Below it is what Argus says about the bytes they actually signed. **DO NOT SIGN for 4 of 4.**

Try your own: paste the input data of any Ethereum Safe `execTransaction` into the box at the top.
We tested this on 51 real, normal Safe transactions too (results in the [README](README.md#safe-x-ray-tested-on-real-attacks-and-on-real-normal-transactions)).

## 3. See a phone's checks (2 minutes)

You cannot sign (you are not a member), but you can see exactly what a member's phone checks.

1. On the dashboard, make a proposal: **Vault note**, type anything, tick members 1 and 2.
   **Untick "Seal it"** (a sealed one only opens on members' phones). Click **Create proposal**.
2. Open [Argus Eye](https://argus-eye.argus-qday.workers.dev) on your phone (or in another tab), choose
   **Create a new key** and set a passphrase. This makes a throwaway testnet key on your device.
3. Scan the QR code, or paste the link under it.

What you will see on the phone:
- what the transaction does, in plain words, decoded from the bytes on the phone;
- **"QoreChain reads these exact bytes the same way."**: the phone asked the chain to describe the same bytes
  and compared;
- the 4 check words. They match the dashboard's, because they come from the exact bytes;
- a refusal: "You are not a member of this treasury." So no signature.

Your proposal does nothing on chain. It needs 2 members.

## 4. Check our claims yourself (1 minute, needs Node 20+ and pnpm)

```
git clone https://github.com/Maveri-Q/Argus && cd Argus
pnpm install
npm run verify
```

38 read-only checks against the live chain. Among them: every treasury transaction carries a
`PQCMultisigSignature`, and **each ML-DSA-87 signature in it is verified again** from the raw bytes on chain,
against the member keys the chain holds. The refused attacks are in no block. The vault's owner is the treasury.

Also, no keys needed:
```
pnpm test                    # 213 TypeScript tests (multisig bytes vs QoreChain's Go code, decoder, X-Ray, trusted lists, sealing, relay)
npm run attack:tamper        # a hacked dashboard swaps the recipient: 3 of 3 checks catch it
npm run attack:hacks         # Bybit, WazirX, Radiant x2: DO NOT SIGN for 4 of 4
```

## Is the live app the code in this repo?

```
npx tsx scripts/release.mts check
```

Checks the ML-DSA-87 release signature, rebuilds both apps from your checkout and compares every byte, then fetches
the live sites and compares again. Details in the [README](README.md#signed-releases-check-that-the-app-is-the-code-on-github).

## What to look for on chain

| What | Transaction |
|---|---|
| First PQ multisig send (2 ML-DSA-87 signatures) | [4C77110C…](https://explore.qore.network/tx/4C77110C0778FB7C77849C5186516EE035D482E0508D752740B17A49CF75E267) |
| Treasury calls its EVM contract (cross-VM) | [B3D28263…](https://explore.qore.network/tx/B3D282635D9F6C540AC78E2F92751C6786723BAF39CA63A0682ED32690B03444) |
| Two devices, signed on a real phone | [B1B1E245…](https://explore.qore.network/tx/B1B1E24549FCF35EC773605C8E2749542E0D83CBD3D464928AEDAFE3884EA46A) |
| Sealed proposal (QoreSeal), sent by the phone itself | [35683B9B…](https://explore.qore.network/tx/35683B9BE1913955512369DA401E67818AA32C7378F85C3291214BAA1CECB7AE) |
| Lost phone recovery: the new treasury (alice, dave, carol) takes the vault | [7AFA5C4E…](https://explore.qore.network/tx/7AFA5C4E328EBE394F2264529FAEF5686E548FB3B8E7ABD76E6A6A913E8D7E78) ([all 5 steps](README.md#lost-phone-recovery-a-drill-with-real-transactions-28-nov)) |

Refused attacks (Q-Day, below threshold, member swap) and every address: [docs/ADDRESSES.md](docs/ADDRESSES.md).

## Where things are

| You want | Read |
|---|---|
| How it works and what it uses | [README.md](README.md) |
| What can still go wrong | [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) |
| Slither, Foundry, CBOM, advisories | [docs/AUDIT.md](docs/AUDIT.md) |
| Every address and transaction | [docs/ADDRESSES.md](docs/ADDRESSES.md) |
| How AI was used, and where it was wrong | [AI_USAGE.md](AI_USAGE.md) |
