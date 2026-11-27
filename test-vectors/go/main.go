// Argus test-vector generator.
//
// Runs QoreChain's own Go code (qorechain-core x/pqc/types) on fixed inputs and writes the
// results to ../multisig.json. The TypeScript tests in packages/argus-core rebuild the same
// inputs and must produce the same bytes, byte for byte.
//
// Usage (from this folder):  go run . > ../multisig.json
package main

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"strings"

	sdkmath "cosmossdk.io/math"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	txtypes "github.com/cosmos/cosmos-sdk/types/tx"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	"github.com/cosmos/gogoproto/proto"
	"github.com/qorechain/qorechain-core/x/pqc/types"
)

// ---- inputs (shared with the TS test through the JSON file)

type AnyIn struct {
	TypeURL  string `json:"typeUrl"`
	ValueHex string `json:"valueHex"`
}
type CoinIn struct {
	Denom  string `json:"denom"`
	Amount string `json:"amount"`
}
type SignerInfoIn struct {
	PubKey   AnyIn  `json:"pubKey"`
	Sequence uint64 `json:"sequence,string"`
}
type TxIn struct {
	Messages         []AnyIn        `json:"messages"`
	Memo             string         `json:"memo"`
	TimeoutHeight    uint64         `json:"timeoutHeight,string"`
	ExtensionOptions []AnyIn        `json:"extensionOptions"`
	NonCritical      []AnyIn        `json:"nonCriticalExtensionOptions"`
	SignerInfos      []SignerInfoIn `json:"signerInfos"`
	FeeAmount        []CoinIn       `json:"feeAmount"`
	GasLimit         uint64         `json:"gasLimit,string"`
	Payer            string         `json:"payer"`
	Granter          string         `json:"granter"`
	Tip              *struct {
		Amount []CoinIn `json:"amount"`
		Tipper string   `json:"tipper"`
	} `json:"tip,omitempty"`
}
type SignBytesCase struct {
	Name          string `json:"name"`
	ChainID       string `json:"chainId"`
	AccountNumber uint64 `json:"accountNumber,string"`
	Sequence      uint64 `json:"sequence,string"`
	AddressHex    string `json:"addressHex"`
	Tx            TxIn   `json:"tx"`
	// outputs from the Go code
	BodyHex      string `json:"bodyHex"`
	AuthInfoHex  string `json:"authInfoHex"`
	B0Hex        string `json:"b0Hex"`
	A0Hex        string `json:"a0Hex"`
	SignBytesHex string `json:"signBytesHex"`
}
type BitmapCase struct {
	N         int    `json:"n"`
	Members   []int  `json:"members"`
	BitmapHex string `json:"bitmapHex,omitempty"`
	Error     bool   `json:"error"`
}
type SignersCase struct {
	N         int    `json:"n"`
	BitmapHex string `json:"bitmapHex"`
	Signers   []int  `json:"signers"`
	Error     bool   `json:"error"`
}
type PopCase struct {
	ChainID     string `json:"chainId"`
	AlgorithmID uint32 `json:"algorithmId"`
	Account     string `json:"account"`
	PubHex      string `json:"pubHex"`
	OutHex      string `json:"outHex"`
}
type File struct {
	Generator         string          `json:"generator"`
	CoreCommit        string          `json:"qorechainCoreCommit"`
	Domain            string          `json:"signBytesDomain"`
	HybridTypeURL     string          `json:"hybridSigTypeUrl"`
	MultisigTypeURL   string          `json:"multisigSigTypeUrl"`
	SignBytes         []SignBytesCase `json:"signBytes"`
	Bitmaps           []BitmapCase    `json:"bitmaps"`
	Signers           []SignersCase   `json:"signers"`
	MemberPossession  []PopCase       `json:"memberPossession"`
}

// ---- helpers

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}
func unhex(s string) []byte { return must(hex.DecodeString(s)) }
func pattern(n int, seed byte) string {
	b := make([]byte, n)
	for i := range b {
		b[i] = seed + byte(i*7)
	}
	return hex.EncodeToString(b)
}
func anys(in []AnyIn) []*codectypes.Any {
	var out []*codectypes.Any
	for _, a := range in {
		out = append(out, &codectypes.Any{TypeUrl: a.TypeURL, Value: unhex(a.ValueHex)})
	}
	return out
}
func coins(in []CoinIn) sdk.Coins {
	var out sdk.Coins
	for _, c := range in {
		amt, ok := sdkmath.NewIntFromString(c.Amount)
		if !ok {
			panic("bad amount " + c.Amount)
		}
		out = append(out, sdk.Coin{Denom: c.Denom, Amount: amt})
	}
	return out
}

func build(c *SignBytesCase) {
	t := c.Tx
	body := &txtypes.TxBody{
		Messages:                    anys(t.Messages),
		Memo:                        t.Memo,
		TimeoutHeight:               t.TimeoutHeight,
		ExtensionOptions:            anys(t.ExtensionOptions),
		NonCriticalExtensionOptions: anys(t.NonCritical),
	}
	auth := &txtypes.AuthInfo{
		Fee: &txtypes.Fee{Amount: coins(t.FeeAmount), GasLimit: t.GasLimit, Payer: t.Payer, Granter: t.Granter},
	}
	for _, s := range t.SignerInfos {
		auth.SignerInfos = append(auth.SignerInfos, &txtypes.SignerInfo{
			PublicKey: &codectypes.Any{TypeUrl: s.PubKey.TypeURL, Value: unhex(s.PubKey.ValueHex)},
			ModeInfo: &txtypes.ModeInfo{Sum: &txtypes.ModeInfo_Single_{
				Single: &txtypes.ModeInfo_Single{Mode: signing.SignMode_SIGN_MODE_DIRECT},
			}},
			Sequence: s.Sequence,
		})
	}
	if t.Tip != nil {
		auth.Tip = &txtypes.Tip{Amount: coins(t.Tip.Amount), Tipper: t.Tip.Tipper}
	}

	// Round-trip through bytes, exactly as the chain sees a tx: it decodes, then calls B0/A0.
	bodyBz := must(proto.Marshal(body))
	authBz := must(proto.Marshal(auth))
	var dBody txtypes.TxBody
	var dAuth txtypes.AuthInfo
	if err := proto.Unmarshal(bodyBz, &dBody); err != nil {
		panic(err)
	}
	if err := proto.Unmarshal(authBz, &dAuth); err != nil {
		panic(err)
	}
	b0 := must(types.MultisigBodyB0(&dBody))
	a0 := must(types.MultisigAuthInfoA0(&dAuth))
	sb := types.MultisigSignBytes(c.ChainID, c.AccountNumber, c.Sequence, unhex(c.AddressHex), b0, a0)

	c.BodyHex = hex.EncodeToString(bodyBz)
	c.AuthInfoHex = hex.EncodeToString(authBz)
	c.B0Hex = hex.EncodeToString(b0)
	c.A0Hex = hex.EncodeToString(a0)
	c.SignBytesHex = hex.EncodeToString(sb)
}

func main() {
	send := AnyIn{"/cosmos.bank.v1beta1.MsgSend", pattern(90, 0x0a)}
	crossvm := AnyIn{"/qorechain.crossvm.v1.MsgCrossVMCall", pattern(160, 0x33)}
	hybrid := AnyIn{types.HybridSigTypeURL, pattern(64, 0x51)}
	multi := AnyIn{types.MultisigSigTypeURL, pattern(200, 0x77)}
	other := AnyIn{"/example.v1.OtherExtension", pattern(12, 0x90)}
	other2 := AnyIn{"/example.v1.SecondExtension", pattern(5, 0xa0)}
	msPub := AnyIn{"/cosmos.crypto.multisig.LegacyAminoPubKey", pattern(120, 0x05)}
	fee := []CoinIn{{"uqor", "150000"}}

	cases := []SignBytesCase{
		{Name: "plain send, no extensions", ChainID: "qorechain-diana", AccountNumber: 42, Sequence: 0,
			AddressHex: pattern(20, 0x01),
			Tx: TxIn{Messages: []AnyIn{send}, Memo: "argus", FeeAmount: fee, GasLimit: 200000}},
		{Name: "multisig + hybrid extensions stripped, others kept in order, signer info dropped",
			ChainID: "qorechain-diana", AccountNumber: 1234567, Sequence: 9,
			AddressHex: "7c9b9bfd12b42eaae40f8feeb4ec547e19fd98cc",
			Tx: TxIn{Messages: []AnyIn{send, crossvm}, Memo: "argus: treasury admin call",
				ExtensionOptions: []AnyIn{other, multi, hybrid, other2},
				NonCritical:      []AnyIn{other},
				SignerInfos:      []SignerInfoIn{{msPub, 9}},
				FeeAmount:        fee, GasLimit: 1300000, Payer: "qor1payer", Granter: "qor1granter"}},
		{Name: "tip, timeout height, unicode memo, big numbers",
			ChainID: "qorechain-diana", AccountNumber: 1<<63 + 5, Sequence: 1<<40 + 3,
			AddressHex: pattern(20, 0xf0),
			Tx: TxIn{Messages: []AnyIn{send}, Memo: "Q-Day ✓ 量子", TimeoutHeight: 10813999,
				ExtensionOptions: []AnyIn{multi},
				SignerInfos:      []SignerInfoIn{{msPub, 1}, {msPub, 2}},
				FeeAmount:        []CoinIn{{"uqor", "1"}, {"uzzz", "99999999999999999999"}}, GasLimit: 1,
				Tip: &struct {
					Amount []CoinIn `json:"amount"`
					Tipper string   `json:"tipper"`
				}{[]CoinIn{{"uqor", "7"}}, "qor1tipper"}}},
		{Name: "empty body, empty fee, 32-byte address, other chain",
			ChainID: "qorechain-vladi", AccountNumber: 0, Sequence: 0, AddressHex: pattern(32, 0x40),
			Tx: TxIn{}},
		{Name: "only stripped extensions",
			ChainID: "qorechain-diana", AccountNumber: 7, Sequence: 3, AddressHex: pattern(20, 0x11),
			Tx: TxIn{Messages: []AnyIn{send}, ExtensionOptions: []AnyIn{hybrid, multi}, FeeAmount: fee, GasLimit: 5}},
	}
	for i := range cases {
		build(&cases[i])
	}

	var bitmaps []BitmapCase
	for _, b := range []BitmapCase{
		{N: 1, Members: []int{0}}, {N: 3, Members: []int{0, 2}}, {N: 3, Members: []int{2, 0}},
		{N: 3, Members: []int{1}}, {N: 3, Members: []int{}}, {N: 8, Members: []int{0, 7}},
		{N: 9, Members: []int{8}}, {N: 16, Members: []int{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15}},
		{N: 3, Members: []int{3}}, {N: 3, Members: []int{-1}}, {N: 3, Members: []int{1, 1}},
	} {
		bm, err := types.MultisigBitmap(b.N, b.Members)
		if err != nil {
			b.Error = true
		} else {
			b.BitmapHex = hex.EncodeToString(bm)
		}
		bitmaps = append(bitmaps, b)
	}

	var signers []SignersCase
	for _, s := range []SignersCase{
		{N: 3, BitmapHex: "05"}, {N: 3, BitmapHex: "07"}, {N: 3, BitmapHex: "00"},
		{N: 9, BitmapHex: "0101"}, {N: 16, BitmapHex: "ffff"},
		{N: 3, BitmapHex: "08"}, {N: 3, BitmapHex: "0500"}, {N: 9, BitmapHex: "01"}, {N: 9, BitmapHex: "0102"},
	} {
		got, err := types.PQCMultisigSignature{Bitmap: unhex(s.BitmapHex)}.Signers(s.N)
		if err != nil {
			s.Error = true
		} else {
			s.Signers = append([]int{}, got...)
		}
		signers = append(signers, s)
	}

	pops := []PopCase{
		{ChainID: "qorechain-diana", AlgorithmID: 1, Account: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", PubHex: pattern(64, 0x21)},
	}
	for i := range pops {
		pops[i].OutHex = hex.EncodeToString(types.MultisigMemberPossessionSignBytes(
			pops[i].ChainID, pops[i].AlgorithmID, pops[i].Account, unhex(pops[i].PubHex)))
	}

	commit := "unknown"
	if out, err := exec.Command("git", "-C", "../../_ref/qorechain-core", "rev-parse", "HEAD").Output(); err == nil {
		commit = strings.TrimSpace(string(out))
	}
	f := File{
		Generator:       "test-vectors/go (go run .), calling qorechain-core x/pqc/types",
		CoreCommit:      commit,
		Domain:          types.MultisigSignBytesDomain,
		HybridTypeURL:   types.HybridSigTypeURL,
		MultisigTypeURL: types.MultisigSigTypeURL,
		SignBytes:       cases, Bitmaps: bitmaps, Signers: signers, MemberPossession: pops,
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(f); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
