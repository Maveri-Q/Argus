# Testnet addresses

Network: `qorechain-diana` (testnet only, test QOR has no value).
List every address below on the project page.

| Role | qor1 address | EVM form |
|---|---|---|
| Treasury (2-of-3 multisig) | `qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg` | `0x7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc` |
| Member 0 (alice) | `qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm` | |
| Member 1 (carol) | `qor1363lkyqztapj4ncf8wp8cp9vn3s5eflwgyxtuy` | |
| Member 2 (bob) | `qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj` | |
| Deployer (eth_secp256k1 unified account, no power after deploy) | `qor1z3wgux3us5tjraluraptwn00039wtt368z236v` | `0x145c8e1a3c851721f7FC1F42B74dEF7C4Ae5ae3a` |

## Contracts

| Contract | EVM address | Owner |
|---|---|---|
| ArgusVault (Ownable2Step) | `0x9b5a797e9ed298f808e32912ed77516d67b238b7` | treasury `0x7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc` |

Member numbers follow the multisig's own order (sorted by address).

## Transactions

| Date (UTC) | What | Tx hash |
|---|---|---|
| 26 Nov 22:20 | alice registers her ML-DSA-87 key (`MsgRegisterPQCKeyV2`, proof of possession) | `4AAD70490685F45E3AC635109429D46265919534ED05F209F7FEB4703D1E23E2` |
| 26 Nov 22:20 | alice funds bob 15, carol 15, treasury 30 QOR (hybrid-signed, `PQCHybridSignature`) | `99F973C4DC9DDDFF1E4632E6CFB25C8A94666EE1619B023E59334FF96EDA348A` |
| 26 Nov 22:2x | bob registers his ML-DSA-87 key (proof of possession) | `99D65218BFECBD5DC4A5E2598F116C42C307451F83DF77408B2F3835C2D2FE77` |
| 26 Nov 22:2x | carol registers her ML-DSA-87 key (proof of possession) | `B3D8AE38459B51E981318FE9E258217130739172AE254AB14407136A0439194C` |
| 26 Nov, h 10813442 | Treasury registers its PQ member set, 2-of-3 ML-DSA-87 (`MsgRegisterPQCMultisig`, classical bootstrap) | `B49F49E8912DD29B05CCF468C7F3A2C2A8D943C237D74DAF771F056787CE13B5` |
| 26 Nov 22:25, h 10813460 | **Day-1 gate:** treasury sends 1 QOR to alice, approved by alice + bob with 2 ML-DSA-87 signatures (`PQCMultisigSignature`, bitmap 0x05) + classical 2-of-3 DIRECT | `4C77110C0778FB7C77849C5186516EE035D482E0508D752740B17A49CF75E267` |
| 26 Nov | alice funds the deployer 8 QOR (hybrid) | `4453F0DC5251EAEB78CCEAB17FDA4A476F191252B8D240D241104F67538E9B81` |
| 26 Nov | deployer registers its ML-DSA-87 key | `7313B320D63DCD6D31607044CA77F91A2CEF3FC880342CBE7D43D2FE0835D059` |
| 26 Nov | deployer opens an EVM window (300 blocks, 2 txs, hybrid-signed) | `43AD1573DCB9D98425EA9BEF2FC12253DE49D79062A1EE9422AB8D0D7E56C63A` |
| 26 Nov, EVM block 10813768 | deploy ArgusVault, owner = treasury | `0x73a7e230986fefb50d6f4feefd532f08875b09322e52cdae0a32f7ea012b2dc0` |
| 26 Nov, h 10813803 | **Day-2 gate:** treasury calls `ArgusVault.setNote(...)` via `MsgCrossVMCall`, approved by alice + carol with 2 ML-DSA-87 signatures | `B3D282635D9F6C540AC78E2F92751C6786723BAF39CA63A0682ED32690B03444` |
| 27 Nov, h 10827552 | First tx through argus-core's two-round **proposal flow** (`scripts/09-proposal-flow.ts`): chain decode checked, PQ by alice + carol, classical by alice + bob, final body checked. Treasury sends 0.1 QOR to alice. Fingerprint `quantum horse crowd moment` | `322D408E18365DC7661E936CC76FCCAB2C6EB9CD77DC91EDE1A2327C726E65D2` |
| 27 Nov, h 10832701 | **Day 3 gate: first real two-device signing.** Proposal made on the live dashboard; alice signed on an Android phone (Argus Eye, QR scan), carol on a laptop browser. Both phones checked the chain's own reading and the final body, then the dashboard broadcast. MsgCrossVMCall sets the vault note to "first phone test" (read back with `cast call`). Gas 352,325 of 700,000. Fingerprint `interest juice nut path` | `B1B1E24549FCF35EC773605C8E2749542E0D83CBD3D464928AEDAFE3884EA46A` |

## Refused attempts (attack lab)

These are refused in CheckTx, so they are not in any block and cost no fee. The hash is what the
node computed for the refused bytes.

| Date (UTC) | Attack | Chain answer | Hash of refused tx |
|---|---|---|---|
| 26 Nov | Q-Day: all 3 classical keys, no PQ signatures (`scripts/attack-01-qday.ts`) | code 325 "PQC multisig signature required" | `E6C41EA8306AC85B9C8ABB62BEA193F19D01D54D68BFAA73D4640D78BB48676B` |

## Deployed apps (Cloudflare, free plan, deployed 27 Nov 2026)

| What | URL | Notes |
|---|---|---|
| Relay | https://argus-relay.argus-qday.workers.dev | Worker + one Durable Object. Stores only public data. CORS limited to the two apps below and localhost. |
| Argus Eye (phone) | https://argus-eye.argus-qday.workers.dev | Static files only. Talks to the chain directly over wss://rpc-testnet.qore.host/websocket. |
| Dashboard | https://argus-dashboard.argus-qday.workers.dev | Static files only. Holds no keys. |
