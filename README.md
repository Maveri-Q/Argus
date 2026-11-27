# Argus

A post-quantum multisig treasury on QoreChain. Every approval is signed with ML-DSA-87 by the members' phones,
and every phone checks what it signs against the chain's own reading of the bytes.
Built for the "Build Before Q-Day" hackathon. Testnet only (`qorechain-diana`).

Live apps: [dashboard](https://argus-dashboard.argus-qday.workers.dev) ·
[phone signer (Argus Eye)](https://argus-eye.argus-qday.workers.dev) ·
[Safe X-Ray](https://argus-dashboard.argus-qday.workers.dev/#/xray).
On-chain record: [docs/ADDRESSES.md](docs/ADDRESSES.md). Threat model: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

> The full README (setup, architecture, judge route) is being written. The sections below are final.

## Safe X-Ray: tested on real attacks and on real normal transactions

The X-Ray reads an Ethereum Safe transaction the way a careful signer should. The rules are fixed code
(`packages/argus-core/src/safe-xray.ts`), the same ones the Argus phone uses. No AI decides anything.

### Real attacks: 4 of 4 stopped

Bytes fetched from mainnet nodes by `scripts/fetch-hack-fixtures.mts` into `fixtures/hacks/`. Run `npm run attack:hacks`.

| Hack | What signers saw | What they signed | Argus |
|---|---|---|---|
| [Bybit](https://etherscan.io/tx/0x46deef0f52e3a983b67abf4714448a41dd7ffd6d32d32da69d62081c68ad7882), $1.43B | A normal transfer | DELEGATECALL into an unknown contract | DO NOT SIGN |
| [WazirX](https://etherscan.io/tx/0x48164d3adbab78c2cb9876f6e17f88e321097fcd14cadd57556866e4ef3e185d), $235M | A normal USDT transfer | DELEGATECALL into an unknown contract | DO NOT SIGN |
| [Radiant, Arbitrum](https://arbiscan.io/tx/0x7856552db409fe51e17339ab1e0e1ce9c85d68bf0f4de4c110fc4e372ea02fb1), over $53M (all chains) | Normal data in the Safe app | `transferOwnership` to the attacker's contract | DO NOT SIGN |
| [Radiant, BSC](https://bscscan.com/tx/0xd97b93f633aee356d992b49193e60a571b8c466bf46aaf072368f975dc11841c) | Same | Same | DO NOT SIGN |

Loss figures: rekt.news ([Bybit](https://rekt.news/bybit-rekt), [WazirX](https://rekt.news/wazirx-rekt), [Radiant](https://rekt.news/radiant-capital-rekt2)).

### Real normal transactions: false alarms

Normal Safes use DELEGATECALL all the time, through Safe's own MultiSend library. A checker that stops every
delegatecall would be ignored. So Argus:

- recognises Safe's official libraries by address (MultiSend, MultiSendCallOnly, SignMessageLib, CreateCall,
  SafeMigration, SafeToL2Migration; v1.1.1 to v1.5.0), taken from
  [safe-global/safe-deployments](https://github.com/safe-global/safe-deployments) by `scripts/fetch-safe-libs.mts`.
  Safe deploys them with CREATE2, so the address fixes the code;
- unpacks a MultiSend batch and judges each call inside on its own;
- still stops a delegatecall into anything else, because that is exactly how Bybit and WazirX were drained.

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
| Delegatecall into a non-Safe contract | 1 | 1 |
| Owner or threshold changes (4 direct, 2 in a batch) | 6 | 6, on purpose |

**Result: Argus said DO NOT SIGN on 7 of 51.**
- 6 are owner changes (`addOwnerWithThreshold`, `swapOwner`). Argus stops these on purpose: changing who can sign is
  the one thing every signer must check by hand. In the Argus phone this means typing a confirmation phrase.
- 1 is a real false alarm: a [delegatecall](https://etherscan.io/tx/0x0f5448a62552db4dec826a29358994e0839db6438c1cd786e7b428dee5a05a30)
  into a contract verified on Sourcify as `RecipeExecutor`. It is probably an automation tool the team uses, but
  Argus cannot tell it apart from Bybit's attack contract, so it stops it. We chose this on purpose.

So 1 of the 45 non-admin transactions was stopped (2%). The other 44 got "check carefully", not "looks routine",
because no address book was given: Argus did not know any of these contracts. A team that fills in its address book
gets routine payments marked routine.

**What the check changed.** The first run stopped 8 of 51 and found a gap:
- 5 batches (from 5 different Safes) gave unlimited token approvals. Argus called that DO NOT SIGN. Unlimited
  approvals are common and were not how any of these hacks worked, so they are now HIGH ("check carefully"), with a
  note to prefer the exact amount. The same change applies to Argus's own treasury rules.
- 4 owner swaps (`swapOwner`) only got "unknown function". Argus did not know this Safe admin function and was too
  easy on an owner change. It is now an admin call (CRITICAL), as is `disableModule`.

Limits: one sample, one chain, one day. Argus judges the bytes; it does not know whether a contract's code is safe.

## Sealed proposals (QoreSeal)

Tick "Seal it" when making a proposal. It is encrypted with ML-KEM-1024 to every member's key, so the relay only
stores scrambled data. Each member's key is checked against the chain before sealing. Only the phones can read it,
check it and sign. The last phone sends it. What sealing hides and what it does not:
[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md#sealed-proposals-qoreseal). Check the keys: `npx tsx scripts/16-check-seal.mts`.
