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

**Still owed**
- Byte-for-byte test vectors against the Go code. The chain accepting our bytes is strong evidence,
  but it is not the same as a committed vector test. Go is not installed yet.

**Human decisions**
- Work only inside the Argus folder.
- Go ahead with Day 1 setup.
- The faucet allows one address per 24 h, so Maverick funded only alice. Claude proposed passing QOR
  on from alice. Maverick approved.
