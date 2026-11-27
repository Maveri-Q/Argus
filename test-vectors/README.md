# Test vectors

`multisig.json` is made by QoreChain's own Go code, not by Argus.
`go/main.go` calls these functions in `qorechain-core` `x/pqc/types`:
`MultisigSignBytes`, `MultisigBodyB0`, `MultisigAuthInfoA0`, `MultisigBitmap`,
`PQCMultisigSignature.Signers` and `MultisigMemberPossessionSignBytes`.

`packages/argus-core/test/go-vectors.test.ts` rebuilds every input in TypeScript
and checks that every byte matches. The core commit used is in the file (`qorechainCoreCommit`).

## Make them again

Needs Go 1.26+.

```
git clone https://github.com/qorechain/qorechain-core _ref/qorechain-core
git -C _ref/qorechain-core checkout dbd55d11c125de066cd6958bd57c76023bd5bd93
cd test-vectors/go
CGO_ENABLED=0 go run . > ../multisig.json
```

The first run downloads the Cosmos SDK and its other modules (about 2 GB).
