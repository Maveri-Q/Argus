# Testnet addresses

Network: `qorechain-diana` (testnet only, test QOR has no value).
List every address below on the project page.

| Role | qor1 address | EVM form |
|---|---|---|
| **Treasury now** (2-of-3: alice, dave, carol), since the 28 Nov recovery | `qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz` | `0x81e24fd46233ac48a78c3c03638045c406b07128` |
| First treasury (2-of-3: alice, carol, bob), retired 28 Nov, keeps 0.5 QOR and its history | `qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg` | `0x7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc` |
| Member 0 (alice) | `qor1p4a8enhdepf3c6nsakjl8rn79wp6gpzd5sjusm` | |
| Member 1 (carol) | `qor1363lkyqztapj4ncf8wp8cp9vn3s5eflwgyxtuy` | |
| Member 2 (bob) | `qor1ll2h8u6yakfymch60xsl8eulaq3kezen3q29sj` | |
| Deployer (eth_secp256k1 unified account, no power after deploy) | `qor1z3wgux3us5tjraluraptwn00039wtt368z236v` | `0x145c8e1a3c851721f7FC1F42B74dEF7C4Ae5ae3a` |
| dave (replaced bob in the new treasury; joined with `scripts/19-join.ts`) | `qor13c0kgm3uy9pz4ur7qljcm89mzc4l2nd6lazkpr` | |
| Test phone (made in Argus Eye on a local copy to test "Join a treasury"; holds nothing of value) | `qor1aa7v9d8umnfhs7jx3ykdwy40uepdcv70pn3e8v` | |
| Judge Mode funder (DEMO ONLY; sends test QOR to each judge and their demo treasury) | `qor1pcqpx5yjpqw8htz5qmfqdscazkgacznnjcvnja` | |
| Judge Mode bot 1 (DEMO ONLY; member of demo treasuries only) | `qor1l8g5vt9ypymhz0tsp7xuqd3jup94fy7cmk80f6` | |
| Judge Mode bot 2 (DEMO ONLY; member of demo treasuries only) | `qor17txy9vgme3z9w7qhrd9efkz8ya7surz0mefjpz` | |
| Demo treasury from the script test (bots + a throwaway judge key) | `qor1j2r2f0g3593c9qqh7uzasjhre57zcaqd2vlz7t` | |
| Demo treasury from the browser test (bots + a throwaway judge key made in Argus Eye) | `qor1dv35pjtteladsh26hxzyqgtn04t084yc2twtur` | |

## Contracts

| Contract | EVM address | Owner |
|---|---|---|
| ArgusVault (Ownable2Step) | `0x9b5a797e9ed298f808e32912ed77516d67b238b7` | new treasury `0x81e24fd46233ac48a78c3c03638045c406b07128` (first treasury until 28 Nov) |

Member numbers follow the multisig's own order (sorted by address). First treasury: alice 1, carol 2, bob 3. New treasury: alice 1, dave 2, carol 3.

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
| 27 Nov, h 10867124 | alice registers her ML-KEM-1024 encryption key (QoreSeal, `MsgRegisterKEMKey`, hybrid-signed from her own account) for sealed proposals (`scripts/15-register-kem-keys.ts`). Card in `cards/` | `0BCC99F8FF0FC3F037E3D0242C24CD71B8C4ADCF3BA21EA216569AD92F566A0C` |
| 27 Nov, h 10867144 | bob registers his ML-KEM-1024 key (same script) | `FE9278FA98A27FC1ABE9204ED443C240D7BE74C60D033F0CBE45E567C8BE38B6` |
| 27 Nov, h 10867150 | carol registers her ML-KEM-1024 key (same script) | `8BEF402DA6D88A3B19AD1BA2078067028989B4D66E37E2A1D3D757CF1D41015C` |
| 27 Nov 22:2x, h 10874076 | **First sealed proposal (QoreSeal).** Made on the live dashboard with "Seal it" on: encrypted with ML-KEM-1024 + X25519 to all 3 members, each card checked against the chain first. The relay stored only scrambled data (proposal id `f79db992…7ff0a`). alice (Android phone) and carol (laptop) unsealed it, checked it, signed both rounds; the last device built and sent the tx itself, and the relay accepted the hash only after finding it on chain. Vault note set to "sealed test" (read back over EVM RPC); treasury sequence 5 to 6 | `35683B9BE1913955512369DA401E67818AA32C7378F85C3291214BAA1CECB7AE` |
| 27 Nov, h 10876390 | **Intent Lock + Cross-Check** (`scripts/17-intent-lock.ts --broadcast`). alice proposed the payment the way Argus Eye's "New payment" does: the phone built the tx and wrote the intent from it into the memo ("Argus intent v1, member 1: Pay 0.1 QOR to qor1p4a8… \| to: alice (test) \| why: Intent Lock test"). carol's phone verified alice's ML-DSA-87 signature over the exact bytes and the intent against the decoded bytes, then signed. Treasury sends 0.1 QOR to alice. Sequence 6 | `6CD5B5E20C2DD9524B1B001F56437EDDF3A38640C6D74B6F002A86EDCA22E160` |
| 28 Nov | alice sends dave 2 QOR so his account exists (`scripts/19-join.ts dave`) | `7BE4A56820192F199F9D43B016A6E87371B1E1ACC5F0A1C098D6E911263D55CE` |
| 28 Nov | dave registers his ML-DSA-87 key (classical-only bootstrap, proof of possession), sent over the RPC WebSocket by the same code as Argus Eye's "Join a treasury" | `22E642BF1610E4642E92FB25FD23C40ADA0F53C9D6828A6E7345B27D0173027A` |
| 28 Nov | dave registers his ML-KEM-1024 key (hybrid-signed, same code). Card published to the relay, checked against the chain | `133AF50AA2FAACC701BA7621BB22532D81203C67000F20EDAB1FC83719608944` |
| 28 Nov | alice sends 0.5 QOR to the test phone (`scripts/19-join.ts fund`) | `B7093CFA6D9A37B4C2755ED772FD4E41430FF2BA216CE9F6E0420FA2B074EAE8` |
| 28 Nov | **Join a treasury, from a browser.** The test phone pressed "Register my ML-DSA-87 key" in Argus Eye; the page signed and sent it | `9B3E359BADD9B9A13EFAEF6533D30FE328B484D6A3E9B70A40E47E34499BBCC6` (h 10878149) |
| 28 Nov | Same phone: "Register my encryption key" (ML-KEM-1024) | `D392233D3EF7EE73E4F6FF25C74FF6F9DD793836FCE8B4D443EC505DD8E8578F` (h 10878167) |
| 28 Nov, h 10878489 | **Recovery 1.** bob lost his phone. First treasury starts handing ArgusVault to the new treasury (`transferOwnership`, cross-VM), alice + carol with ML-DSA-87. bob's key never loaded (`scripts/20-recover-lost-phone.ts`) | `10DBDAA6C7327E8743648DBC48398E4AD9599759E89A251B55CDF6D9B2C8FEEC` |
| 28 Nov, h 10878492 | **Recovery 2.** First treasury sends 27.743638 QOR to the new treasury, alice + carol, Intent Lock memo | `B3F2A0B3A6B04ABF05323E8C5071B9CF4A40E379733C07A2806D16696B8D6B6E` |
| 28 Nov, h 10878496 | **Recovery 3.** New treasury registers its member set alice, dave, carol (classical bootstrap, carol + dave) | `B60A4E6B76183C78806C93285184BA127AD9992E5E1047AFDBF24C4000A50F14` |
| 28 Nov, h 10878505 | **Recovery 4.** New treasury accepts ArgusVault (`acceptOwnership`), carol + dave with ML-DSA-87 | `7AFA5C4E328EBE394F2264529FAEF5686E548FB3B8E7ABD76E6A6A913E8D7E78` |
| 28 Nov, h 10878512 | **Recovery 5.** New treasury pays dave 0.1 QOR, dave + carol, Intent Lock memo. Business as usual | `DA1B069237DE00524D8D67FCE60B457C726FA74D35589FEEEC24A5DAD59C3695` |
| 28 Nov | **Judge Mode setup** (`scripts/21-judge-mode.ts setup`). alice sends the demo funder 10 QOR | `115E3CBCC0228425710EA3A234871667D79477FAE20534D32745716888B835C7` |
| 28 Nov | alice sends bot 1 0.5 QOR | `7011764609164DBD5F18A41F34887F68492E40C3B3B50C484E52C7F7BE02C63B` |
| 28 Nov | bot 1 registers its ML-DSA-87 key (proof of possession) | `EE215A8F05D3AC7E1994D046CC66F6BA82C94ED9429DC95B81C76983049C8766` |
| 28 Nov | alice sends bot 2 0.5 QOR | `A76DF91E884ABDD9DDE29B06FD8F1486898AC00551A0E2475D3A8D4CFDF5FF9E` |
| 28 Nov | bot 2 registers its ML-DSA-87 key | `D855A9D6987EF967C29E95AECF84F86D6ADD13E64B1D93FF0D819C2D865F8BDB` |
| 28 Nov | the funder registers its ML-DSA-87 key (the chain refuses classical-only sends from an account without one, code 8) | `0F30F220271067F3484F0AF8F97495FD4F61E267401664AB5284CD1FE094B661` |
| 28 Nov | **Judge Mode, script test** (`scripts/21-judge-mode.ts run`, a stranger's key made in memory). Funder sends the judge 0.3 and the new demo treasury 0.4 QOR in one tx | `8C1E3B247FAE8B8541DACEB205580FA18690631DEE2181D5E06BEA5AB24B9EFE` |
| 28 Nov | the judge registers its ML-DSA-87 key | `DEA2DAF3914AA3F546E8ED6B3D22AF1BED070BB74CBC67C601B033B3257A5001` |
| 28 Nov | the demo treasury registers its member set (bot 1, bot 2, judge; classical bootstrap by the two bots) | `CB049FA0C712E0065CCE68303949DC93DF4ABED15F96FE319D3755C1B4940660` |
| 28 Nov | demo treasury pays the funder 0.01 QOR: judge + a bot, ML-DSA-87, after the bot's own review. 30.6 s from a new key to here | `F916EF016A97ACE31B342A4B5A19376012BEF1F3FB3F162BF73D93CA788F671D` |
| 28 Nov | **Judge Mode, browser test** (Argus Eye on a local copy, clicked through as a stranger). Funder funds the judge and the demo treasury | `EC9E33EE7A2EA1BDCCDED53C86EDF555C6E8AD3838A5EE3C30BF87E99B5FF653` |
| 28 Nov | demo treasury registers its member set | `C357082EEE6D64CDFA7DA4D0B47DCD1515F9E0CD6FBEB11F133C88D02EF6170B` |
| 28 Nov | demo treasury pays the funder 0.01 QOR, proposed and signed in the browser, co-signed by a bot | `412B0EF5789B8EEFD94743F959BE215896AA96DC03385C23CD7FB64AC92B719D` |
| 28 Nov | **Judge Mode live** (relay on Cloudflare, `scripts/21-judge-mode.ts run https://argus-relay.argus-qday.workers.dev`): funder funds a new judge and demo treasury | `A26DBECD22A470731E83F6FEB2896BC39888BE94817D4D19AB266E62DA259A09` |
| 28 Nov | the judge registers its ML-DSA-87 key | `021A92EC8E3793D7678F7AED21F7F7A601F4D7DB8A0C3F4A86AB0E0FA6A00665` |
| 28 Nov | the demo treasury registers its member set (bots sign the bootstrap inside the Worker) | `B239395BFBE1BF0F14A8BB94FBEE8B9BFDD16860F77242E3B73E40F4247D4EDC` |
| 28 Nov | demo treasury pays the funder 0.01 QOR, judge + a bot. 21.8 s from a new key; attack refused at 25.0 s | `FD28DE355BD50A82E83A0DC07523184241D98020E1D705F886FCB369E744D6B3` |
| 28 Nov | **Judge Mode live, clicked through on the public Argus Eye** as a stranger: payment confirmed 65 s after the first click (setup 20 s); the attack refused at 83 s | `742EDDB9C9F2809F971C670FF60664923983F4821F6B24FE550F207C6648360B` |
| 28 Nov | **Be the hacker, live** (`scripts/21-judge-mode.ts run` against the deployed relay after the review-text fix): funder funds a new judge and demo treasury `qor19ct9gefkc0dvtnd39u9yx03f8ze8gk9em3k3nt` | `516A901A2FDB3B1245B39845EEB3D2B634C0B2F157272D70558A59BEC5820894` |
| 28 Nov | the judge registers its ML-DSA-87 key | `8783026E339A3212B8C289DDBAADEB2489163646D2D48D104B9A5428C18F3017` |
| 28 Nov | the demo treasury registers its member set | `27B753565B9FB0F5511572A8A9DC215854B67AB9FE3D7A54C97643481E949CDB` |
| 28 Nov | demo treasury pays the funder 0.01 QOR, judge + a bot. Then all 4 tampers (no tx, nothing signed): "none" passed; recipient and amount caught by Intent Lock and Cross-Check; recipient+intent caught by Cross-Check only. PASS in 30.9 s | `DC24C588D66C5828603A1EBD40A9C93B4FD0C9560BBDB4DF48BB115E8073581C` |
| 29 Nov | **Judge Mode live after the second-review fixes** (`scripts/21-judge-mode.ts run` against the deployed relay): funder funds a new judge and demo treasury `qor1jm0l05rvvlquunqmpcprp3nvst346fp08q8sje` | `F3C768032F1F971CC30F2E36CFF787681289A07AD2F0A578F5EC018DAF935486` |
| 29 Nov | the judge registers its ML-DSA-87 key | `BAD74A3B2F464C2938A572E6C54A9FBF7F118F3D3A67BD6723A3BDFAA4C20CEE` |
| 29 Nov | the demo treasury registers its member set | `2A1D79E94FE3B1ECD673CD8BD67D99587FE53C7366D8AEF29FEED9B3485CD202` |
| 29 Nov | demo treasury pays the funder 0.01 QOR, judge + a bot. All 4 tampers as expected (no tx). PASS in 35.2 s | `409B89C10F6FF50A4AE33A49DADA5E40FBD12BDE739DB6505BF56B9EA2077A05` |
| 29 Nov | **Judge Mode by hand in the redesigned Eye** (local build at localhost:5173, deployed relay): funder funds a new judge `qor1qfrk5mj2xkt3hf6edftdm4nfs590vsr2m6lelj` and demo treasury `qor1z4sn4j7xww2ms3zgfxnvzxs2ljhcvpa9su9wvh` | `CDE95F808E28FE4CA3213B8470F9CFD17D0D00057B6282B4C5ACC8EAAD8BF501` |
| 29 Nov | the judge registers its ML-DSA-87 key | `1880FFC3DEBC1FF5B6C54A0324D0BBBE5398644E608B09621702637748766098` |
| 29 Nov | the demo treasury registers its member set | `E29628FB6F4BAD815B2B7FF9AD545802EDCE34A4F314F83B78F41079D53486A7` |
| 29 Nov | demo treasury pays the funder 0.01 QOR: judge held the eye to sign, a bot signed, receipt shown. Two "swap the recipient" tampers both caught (Intent Lock and Cross-Check, no tx) | `E26697883D764B95BE59131719F6BF52E62784B92ED58208A1297097554237E7` |
| 30 Nov | **Judge Mode by hand in the glass redesign** (local build at localhost:5173, phone size, deployed relay): funder funds a new judge `qor1wh9sqzfw6c656l4lr4qhdtsn5u936gy3yj9m70` and demo treasury `qor1fj8avwj0dsfj73hvjj5qz2vc5uv80wupr607qy` | `F318B72DB9DA5B1AAA5BCE190F2098749F77518B536264D4A3E08ECC640646B4` |
| 30 Nov | the judge registers its ML-DSA-87 key | `B4D805A0BD8CC597BF32A612FE6599B8382B94327A5958ED5730C2935B0CA740` |
| 30 Nov | the demo treasury registers its member set | `7EC740425A3BD305F4736B6744B7635A7EEE8DB456876F3C6E87AED219F9CEFB` |
| 30 Nov | demo treasury pays the funder 0.01 QOR: judge held the new approve button, a bot signed, receipt shown. Three tampers caught with the glass crack (swap recipient, raise amount, sneaky recipient + intent; no tx) | `F28BF2FA0DA65B1B61BB95095A0EB643D48F77B7CCDC5151292A1D6AEF037F83` |
| 30 Nov | same demo treasury pays the funder 0.01 QOR again, after the dark redesign (amount dim until the checks pass, then lit; held the white button). A recipient-swap tamper was caught (red glow, cracked pane, no tx) | `786B025777DB92E427B2004637EA98A01719203CA413CDD83D84A639AA22107C` |
| 1 Dec | alice sends 1 QOR for fees to a friend's phone (a second real person), `qor18ryjek2cyxr378k4zykgv7paap9ym6u5r4zlwt`, before they join | `7323A4485DAE7205DE7602B789116A9D01A85A8FCE24619FAAEAFCB859F6F8CC` |
| 1 Dec | the friend joined from their own phone in Argus Eye (ML-DSA-87 key, ML-KEM-1024 key, card), with their own keys; see the explorer for their address | (their phone's txs) |
| 1 Dec | alice funds a new treasury with the friend, `qor1pzwyh2zld5ry6n0c2ag33xc9f8szepk3l7eg2m` (alice, friend, carol), with 3 QOR (`scripts/22-friend-treasury.ts`) | `CE0A10B006FE86767376D6A2D8AE82B9384ED4DC914AEFA75366BCF1BD7EEEB6` |
| 1 Dec | that treasury registers its ML-DSA-87 member set, 2 of 3, friend in (classical bootstrap, alice + carol) | `F7D801E289D71B1DCEEEF732236D2EEA590D2F5B0BBCFB392E3C9C91CE1259FB` |
| 1 Dec | that treasury pays the friend 0.1 QOR: the friend proposed it and approved on their own phone, alice reviewed and signed (`scripts/22-friend-treasury.ts sign`), sent from the dashboard. Two people, two devices | `2BAE8FF0C6B449C4360523D6615D8C0A5109BB8B91B8B1AC6B2A94DEF4B34AE8` |
| 1 Dec | New treasury with no script: alice and dave add themselves to a dashboard invite; alice sends the new 2-of-2 treasury `qor1n5esqg9zg3feex0muyfcyz3wp93xhghu8yvd5v` its first 0.5 QOR ("Send 0.50 QOR", `scripts/23-new-treasury.ts fund`) | `12413127F66B9DFBC1FBB9188C4B70085F48F0BE343AEA5E775474194E9763EF` |
| 1 Dec | that treasury registers its member set from a setup proposal: alice and dave each review it and sign (`scripts/23-new-treasury.ts sign`, the Eye's own calls); dave's signature sends it. Block 11,074,182, gas 192,317 | `9EA75B0966411231551601CF51A12F9C3EC53F2155CE05E251B770F9CE5A7460` |
| 1 Dec | alice sends Maverick's own phone `qor1tku4mv3927z0qhww87a56r90vdktgtkentkcvm` 1 QOR for fees, so it can join (`scripts/19-join.ts fund`) | `C25FB204975D996481791F7C3B2053F9BA1E889657C6CC3FC77760D097835473` |
| 1 Dec | Two real phones, no script: Maverick made an invite on the live dashboard; Maverick's phone and the friend's phone each tapped "Add me"; Maverick's phone sends the new 2-of-2 treasury `qor10h89wlvrqt32r40scrf0sshzvukurpfwq3qhs7` 0.5 QOR ("Send 0.50 QOR") | `67A5952024A5CCE686DE0C00D7036CF296828FF3C8C1045E50611FC97B582263` |
| 1 Dec | that treasury registers its member set: Maverick's phone started the setup, both phones reviewed and signed it in Argus Eye, the last signature sent it. Block 11,076,284 | `ADC397465A5AFF35634F71541A66338B87A450AC505B8ACE800261B449F16A82` |
| 1 Dec | **Judge Mode on a fresh browser** (phone-sized, never used Argus; for the README pictures). Funder sends the judge and the new demo treasury `qor1n00r9smjm4cf492m04hg0hqenpujyk6sga9tu4` test QOR | `CB2CBCA16498A499E2565D8320907BFD4B0655E45CB55D81E5B689A1E5B8760D` |
| 1 Dec | that demo treasury registers its member set (the judge's key and the two bots) | `151BB7A2DD9A963BD5DC91B772E64C14A147A17DB7CCC03AD106CEF27B634A43` |
| 1 Dec | after "Be the hacker" (Swap the recipient: the phone refused, nothing signed), the honest test payment: 0.01 QOR to the funder, signed by the judge's browser and a bot | `EA852D14ABE427B3C52EE394BC3F3A9F3A7EBF400ED89422353E132B0A81A4A4` |
| 1 Dec | alice tops up the Judge Mode funder with 10 QOR before judging (1.84 -> 11.84 QOR; `scripts/21-judge-mode.ts topup`) | `3C138C5FE0A6A97C21257D36B9B896C53CFFE89DA59ADCA82B1C1047006FAE39` |
| 2 Dec | **Team Tamper Alarm, live on the public Argus Eye** (a fresh browser). Funder sends the judge `qor1dhzr3rc9dpdu22g3pmnqfzj4rvjznaq43usx4p` and the new demo treasury `qor1uj5y2ppv44yh4epufj9ve7k33m96eh28kf6fe9` test QOR | `765EBC878CCFAE64740D79454088698CD34D8EC5DB03D6935321C04EB8A11944` |
| 2 Dec | the judge registers its ML-DSA-87 key | `D3E007621F6EB60018F4172177F56D97BFB9818970D053F1E0EDF1FE378284DE` |
| 2 Dec | that demo treasury registers its member set. Then "Be the hacker", Raise the amount: the phone refused (Intent Lock, Cross-Check), signed an alarm with the judge's ML-DSA-87 key, the relay checked it against that key on chain, and the dashboard showed the red banner after checking it again. The alarm is off chain: no transaction | `B6877AF32C71BA1C427B5FE17F083752635C097D1CA5056589D679DDECB92445` |

## Refused attempts (attack lab)

These are refused in CheckTx, so they are not in any block and cost no fee. The hash is what the
node computed for the refused bytes.

| Date (UTC) | Attack | Chain answer | Hash of refused tx |
|---|---|---|---|
| 26 Nov | Q-Day: all 3 classical keys, no PQ signatures (`scripts/attack-02-qday.ts`) | code 325 "PQC multisig signature required" | `E6C41EA8306AC85B9C8ABB62BEA193F19D01D54D68BFAA73D4640D78BB48676B` |
| 27 Nov | Below threshold: 1 of 2 PQ signatures, full classical 2-of-3; self-send of 1 uqor (`scripts/attack-03-below-threshold.ts`) | code 323 "1 of 3 members signed …, the threshold is 2: PQC multisig signature below the threshold" | `8AD3B6E2A6F0C524613361B81606CB5EE980D0F834E5EA284BB48DFD52E57A5D` |
| 27 Nov | Replay: the exact bytes of Day 1 tx 4C77110C sent again (`scripts/attack-04-replay.ts`) | simulate: "account sequence mismatch, expected 5, got 1"; broadcast: code 19 (tx already seen). Run again later the same day (treasury at sequence 6): broadcast refused with code 324 "PQC multisig member signature verification failed", because the old signatures were for sequence 1 | `4C77110C0778FB7C77849C5186516EE035D482E0508D752740B17A49CF75E267` (the original's hash) |
| 27 Nov | Member swap, Q-Day: re-register the member set with all 3 classical keys and no PQ signature (`scripts/attack-05-member-swap.ts`). Same keys and threshold, so harmless if accepted | code 325 "… every transaction it signs needs at least 2 member signatures in a PQCMultisigSignature extension" | `FE48A7AEEC23C33771C4EEE0733334CEAFE3A2914290E847CB68E0D8FDE7B336` |
| 27 Nov | Member swap with 1 of 2 PQ signatures (same script) | code 323 "PQC multisig signature below the threshold". Member set still 2 of 3, version 1 afterwards | `50A7734E3679A8C2C7610D0841E257C5B7116E4780E7514FF8063B16D4EA1F54` |

Local results (no transaction needed), 27 Nov:
- Intent Lock attacks (`scripts/17-intent-lock.ts`, phone logic against the live chain, hacked relay played in-process),
  4 of 4 refused: (2a) a hacked dashboard changes the recipient but keeps the signed intent: "the signed intent says …";
  (2b) it also rewrites the intent and copies alice's real signature across: Cross-Check, "Member 1's signature does
  not match these bytes"; (3a) the intent is "signed" as member 1 with an outsider's ML-DSA-87 key: Cross-Check
  refuses; (3b) the intent claims to be from member 4 of 3: refused.
- Tampered proposal (`scripts/attack-01-tampered-proposal.ts`, checks run against the live chain): 3 of 3 checks caught a
  swapped recipient: the phone's words and decoded text differ, the chain's own reading differs from a lying decoder's
  text, and a swapped final body is refused before round 2.
- Hack Replay (`scripts/attack-06-hack-replay.ts`): DO NOT SIGN for 4 of 4 real attack transactions (Bybit, WazirX,
  Radiant on Arbitrum and BSC). Bytes from mainnet in `fixtures/hacks/`.

## Deployed apps (Cloudflare, free plan, deployed 27 Nov 2026)

| What | URL | Notes |
|---|---|---|
| Relay | https://argus-relay.argus-qday.workers.dev | Worker + one Durable Object. Stores only public data. CORS limited to the two apps below and localhost. |
| Argus Eye (phone) | https://argus-eye.argus-qday.workers.dev | Static files only. Talks to the chain directly over wss://rpc-testnet.qore.host/websocket. |
| Dashboard | https://argus-dashboard.argus-qday.workers.dev | Static files only. Holds no keys. |
