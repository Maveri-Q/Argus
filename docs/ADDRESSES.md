# Testnet addresses

Network: `qorechain-diana` (testnet only, test QOR has no value).
List every address below on the project page.

| Role | qor1 address | EVM form |
|---|---|---|
| Treasury (2-of-3 multisig) | `qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg` | `0x7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc` |
| Member 0 (alice) | `qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm` | |
| Member 1 (carol) | `qor1363lkyqztapj4ncf8wp8cp9vn3s5eflwgyxtuy` | |
| Member 2 (bob) | `qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj` | |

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

## Refused attempts (attack lab)

These are refused in CheckTx, so they are not in any block and cost no fee. The hash is what the
node computed for the refused bytes.

| Date (UTC) | Attack | Chain answer | Hash of refused tx |
|---|---|---|---|
| 26 Nov | Q-Day: all 3 classical keys, no PQ signatures (`scripts/attack-01-qday.ts`) | code 325 "PQC multisig signature required" | `E6C41EA8306AC85B9C8ABB62BEA193F19D01D54D68BFAA73D4640D78BB48676B` |
