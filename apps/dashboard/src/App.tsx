// Argus dashboard: see the treasury, propose, collect signatures, broadcast.
// It holds no keys. Phones do all signing. It reads the chain directly (RPC WebSocket for QoreChain,
// EVM RPC for the vault), so it does not trust the relay for any number it shows.
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { XRayPage } from "./XRay.tsx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { fromBase64, toHex, fromBech32, fromHex } from "@cosmjs/encoding";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { sha256 } from "@noble/hashes/sha2.js";
import { crossvm, qorechainRegistry } from "@qorechain/sdk";
import { createPublicClient, http, defineChain, encodeFunctionData, parseAbi, isAddress, type Hex } from "viem";
import {
  ChainSocket, fetchAccount, fetchMemberSet, fetchBalances, RelayClient, buildProposal, proposalFingerprint,
  sealForMembers, proposalId, decodeMessage, intentSentence, intentMemo, parseIntentMemo,
  summaryFromBytes, describeIntent, assessRisk, formatCoin, txByHash, DEFAULT_RPC_WS,
  type ChainAccount, type ChainMemberSet, type RelayRecord, type Proposal,
} from "@argus/core";

const CHAIN_ID = "qorechain-diana";
const EXPLORER = "https://explore.qore.network";
// The current treasury (alice, dave, carol). The first one (alice, carol, bob) was retired on 28 Nov after bob lost his phone.
const DEFAULT_TREASURY = "qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz";
const RETIRED_TREASURY = "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg";
const DEFAULT_VAULT = "0x9b5a797e9ed298f808e32912ed77516d67b238b7";
const host = typeof location !== "undefined" ? location.hostname : "localhost";
const RELAY = import.meta.env.VITE_RELAY_URL ?? `${location.protocol}//${host}:8787`;
const EYE = import.meta.env.VITE_EYE_URL ?? `${location.protocol}//${host}:5173`;

const qoreEvm = defineChain({ id: 9800, name: "QoreChain testnet", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } } });
const evm = createPublicClient({ chain: qoreEvm, transport: http() });
const VAULT_ABI = parseAbi([
  "function owner() view returns (address)",
  "function pendingOwner() view returns (address)",
  "function note() view returns (string)",
  "function paused() view returns (bool)",
  "function perReleaseLimit() view returns (uint256)",
  "function setNote(string n)",
  "function setPaused(bool p)",
  "function setPerReleaseLimit(uint256 limit)",
]);

interface Treasury {
  address: string;
  account: ChainAccount;
  members: ChainMemberSet | null;
  memberAddrs: string[];
  balances: { denom: string; amount: string }[];
}

async function loadTreasury(address: string): Promise<Treasury> {
  const c = new ChainSocket(DEFAULT_RPC_WS);
  try {
    const [account, members, balances] = await Promise.all([fetchAccount(c, address), fetchMemberSet(c, address), fetchBalances(c, address)]);
    const memberAddrs = account.memberClassicalKeys.map((k) => pubkeyToAddress(encodeSecp256k1Pubkey(k), "qor"));
    return { address, account, members, memberAddrs, balances };
  } finally {
    c.close();
  }
}

export function App() {
  const [treasuryAddr, setTreasuryAddr] = useState(DEFAULT_TREASURY);
  const [t, setT] = useState<Treasury | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<string | null>(location.hash.match(/#\/p\/([0-9a-f]{64})/)?.[1] ?? null);
  const [xray, setXray] = useState(location.hash === "#/xray");
  const [tick, setTick] = useState(0);
  const relay = useMemo(() => new RelayClient(RELAY), []);

  useEffect(() => {
    setErr("");
    loadTreasury(treasuryAddr).then(setT, (e) => setErr(e.message));
  }, [treasuryAddr, tick]);
  useEffect(() => {
    const f = () => {
      setOpen(location.hash.match(/#\/p\/([0-9a-f]{64})/)?.[1] ?? null);
      setXray(location.hash === "#/xray");
    };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const go = (id: string | null) => (location.hash = id ? `#/p/${id}` : "");

  return (
    <main>
      <header>
        <strong>Argus</strong>
        <span className="muted">post-quantum treasury · testnet {CHAIN_ID}</span>
        <nav>
          <a href="#/" className={xray ? "" : "active"}>Treasury</a>
          <a href="#/xray" className={xray ? "active" : ""}>Safe X-Ray &amp; Hack Replay</a>
        </nav>
      </header>
      {xray ? <XRayPage /> : <>
      <label className="inline">Treasury <input value={treasuryAddr} onChange={(e) => setTreasuryAddr(e.target.value.trim())} /></label>
      <p className="small">
        {treasuryAddr === DEFAULT_TREASURY
          ? <>This treasury replaced the first one on 28 Nov, after bob lost his phone. alice and carol moved everything here with dave. <a href="#/" onClick={(e) => { e.preventDefault(); setTreasuryAddr(RETIRED_TREASURY); }}>See the first treasury and its history</a>.</>
          : treasuryAddr === RETIRED_TREASURY
            ? <>The first treasury (alice, carol, bob). Retired on 28 Nov: bob lost his phone. <a href="#/" onClick={(e) => { e.preventDefault(); setTreasuryAddr(DEFAULT_TREASURY); }}>Back to the current treasury</a>.</>
            : null}
      </p>
      {err && <p className="bad">{err}</p>}
      {open ? (
        <ProposalPage id={open} relay={relay} t={t} onBack={() => { go(null); setTick((x) => x + 1); }} />
      ) : (
        t && (
          <>
            <Overview t={t} />
            <Vault treasuryEvm={"0x" + toHex(fromBech32(t.address, 90).data)} />
            <NewProposal t={t} relay={relay} onCreated={go} />
            <ProposalList t={t} relay={relay} onOpen={go} />
          </>
        )
      )}
      </>}
    </main>
  );
}


function Overview({ t }: { t: Treasury }) {
  const ms = t.members;
  return (
    <section>
      <h2>Treasury</h2>
      <p className="mono">{t.address}</p>
      <p>Balance: <strong>{t.balances.map(formatCoin).join(" + ") || "0 QOR"}</strong></p>
      <p>{ms ? `${ms.threshold} of ${ms.publicKeys.length} members must sign with ML-DSA-87 (post-quantum). Member set version ${ms.version}.` : "No post-quantum member set registered."} Next transaction #{t.account.sequence.toString()}.</p>
      <table>
        <thead><tr><th>#</th><th>Member</th><th>Post-quantum key (SHA-256)</th></tr></thead>
        <tbody>
          {t.memberAddrs.map((a, i) => (
            <tr key={a}>
              <td>{i + 1}</td>
              <td className="mono"><a href={`${EXPLORER}/account/${a}`} target="_blank" rel="noreferrer">{a}</a></td>
              <td className="mono">{ms?.publicKeys[i]?.length ? toHex(sha256(ms.publicKeys[i])).slice(0, 16) + "…" : <span className="bad">none</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Vault({ treasuryEvm }: { treasuryEvm: string }) {
  const [v, setV] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    const read = (functionName: any) => evm.readContract({ address: DEFAULT_VAULT as Hex, abi: VAULT_ABI, functionName });
    Promise.all([read("owner"), read("pendingOwner"), read("note"), read("paused"), read("perReleaseLimit")])
      .then(([owner, pendingOwner, note, paused, limit]) => setV({ owner, pendingOwner, note, paused, limit }), (e) => setErr(e.shortMessage ?? e.message));
  }, []);
  return (
    <section>
      <h2>Owned EVM contract</h2>
      <p>ArgusVault <span className="mono">{DEFAULT_VAULT}</span></p>
      {err && <p className="bad">{err}</p>}
      {v && (
        <>
          <p>Owner: <span className="mono">{v.owner}</span> {String(v.owner).toLowerCase() === treasuryEvm.toLowerCase() ? <span className="good">(this treasury)</span> : <span className="bad">(not this treasury)</span>}</p>
          {v.pendingOwner !== "0x0000000000000000000000000000000000000000" && <p className="bad">Pending new owner: {v.pendingOwner}</p>}
          <p>Paused: {String(v.paused)} · Release limit: {v.limit.toString() === "0" ? "none" : v.limit.toString()} · Note: “{v.note}”</p>
        </>
      )}
    </section>
  );
}

type Kind = "send" | "note" | "pause" | "unpause" | "limit";

// A sealed proposal can only be read by members' phones. The browser that made it keeps its own copy so it can
// show it; nobody else's dashboard can. Browser storage can be missing (private mode), so this is best effort.
const LOCAL = "argus-own-proposal:";
const keepLocal = (id: string, p: Proposal) => { try { localStorage.setItem(LOCAL + id, JSON.stringify(p)); } catch { /* not kept */ } };
const readLocal = (id: string): Proposal | null => { try { const v = localStorage.getItem(LOCAL + id); return v ? JSON.parse(v) : null; } catch { return null; } };

async function sealForTreasury(p: Proposal, t: Treasury, relay: RelayClient) {
  if (!t.members) throw new Error("No post-quantum member set on chain.");
  const c = new ChainSocket(DEFAULT_RPC_WS);
  try {
    return await sealForMembers(p, t.members, relay, c);
  } finally {
    c.close();
  }
}

function NewProposal({ t, relay, onCreated }: { t: Treasury; relay: RelayClient; onCreated: (id: string) => void }) {
  const [kind, setKind] = useState<Kind>("send");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("0.1");
  const [text, setText] = useState("");
  const threshold = t.members?.threshold ?? 2;
  const [signers, setSigners] = useState<number[]>(Array.from({ length: threshold }, (_, i) => i));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [sealed, setSealed] = useState(true);
  const [proposer, setProposer] = useState(0);

  const create = async () => {
    setErr("");
    setBusy(true);
    try {
      if (!t.account.multisig) throw new Error("The treasury has no multisig key on chain yet.");
      if (signers.length !== threshold) throw new Error(`Pick exactly ${threshold} members for the final round.`);
      let messages: { typeUrl: string; value: Uint8Array }[];
      let title: string;
      let gas = 350_000n;
      if (kind === "send") {
        let prefix = "";
        try { prefix = fromBech32(to, 90).prefix; } catch { /* fall through */ }
        if (prefix !== "qor") throw new Error("That is not a valid QoreChain address (qor1…). Check it for typos.");
        if (!/^\d+(\.\d{1,6})?$/.test(amount)) throw new Error("Amount: a number of QOR with up to 6 decimals.");
        const [w, f = ""] = amount.split(".");
        const uqor = (BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"))).toString();
        messages = [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: t.address, toAddress: to, amount: [{ denom: "uqor", amount: uqor }] }).finish() }];
        title = `Send ${amount} QOR to ${to.slice(0, 12)}…`;
      } else {
        let data: Hex;
        if (kind === "note") { data = encodeFunctionData({ abi: VAULT_ABI, functionName: "setNote", args: [text] }); title = `Vault: set note "${text.slice(0, 30)}"`; }
        else if (kind === "pause" || kind === "unpause") { data = encodeFunctionData({ abi: VAULT_ABI, functionName: "setPaused", args: [kind === "pause"] }); title = `Vault: ${kind}`; }
        else { if (!/^\d+$/.test(text)) throw new Error("Limit: a whole number of token units (0 = no limit)."); data = encodeFunctionData({ abi: VAULT_ABI, functionName: "setPerReleaseLimit", args: [BigInt(text)] }); title = `Vault: release limit ${text}`; }
        if (!isAddress(DEFAULT_VAULT)) throw new Error("bad vault address");
        const any = qorechainRegistry().encodeAsAny(crossvm.crossVmCall({ sender: t.address, sourceVm: "cosmwasm", targetVm: "evm", targetContract: DEFAULT_VAULT, payload: fromHex(data.slice(2)), funds: [] }));
        messages = [{ typeUrl: any.typeUrl, value: any.value }];
        gas = 700_000n;
      }
      // Intent Lock: the sentence comes from the messages themselves. The proposer's phone must confirm it first.
      const sentence = intentSentence(messages.map((m) => decodeMessage(m.typeUrl, m.value)), t.address);
      if (!sentence) throw new Error("Argus cannot describe this transaction in words, so it cannot be proposed.");
      const memo = intentMemo({ proposer, sentence });
      const p = buildProposal({
        chainId: CHAIN_ID, treasury: t.address, multisig: t.account.multisig, accountNumber: t.account.accountNumber, sequence: t.account.sequence,
        messages, memo, gas, classicalSigners: signers, title,
      });
      if (sealed) {
        const sp = await sealForTreasury(p, t, relay);
        const { id } = await relay.createSealed(sp);
        keepLocal(id, p);
        onCreated(id);
      } else {
        const { id } = await relay.create(p);
        onCreated(id);
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h2>New proposal</h2>
      <div className="tabs">
        {(["send", "note", "pause", "unpause", "limit"] as Kind[]).map((k) => (
          <button key={k} className={k === kind ? "" : "secondary"} onClick={() => setKind(k)}>
            {{ send: "Send QOR", note: "Vault note", pause: "Pause vault", unpause: "Unpause vault", limit: "Release limit" }[k]}
          </button>
        ))}
      </div>
      {kind === "send" && (
        <>
          <label>To (qor1…)<input value={to} onChange={(e) => setTo(e.target.value.trim())} /></label>
          <label>Amount (QOR)<input value={amount} onChange={(e) => setAmount(e.target.value.trim())} /></label>
        </>
      )}
      {(kind === "note" || kind === "limit") && <label>{kind === "note" ? "Note text" : "Limit (token units, 0 = none)"}<input value={text} onChange={(e) => setText(e.target.value)} /></label>}
      <label>Proposed by (this member's phone confirms the intent first)
        <select value={proposer} onChange={(e) => setProposer(Number(e.target.value))}>
          {t.memberAddrs.map((a, i) => <option key={a} value={i}>Member {i + 1}: {a.slice(0, 16)}…</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Members who give the final (classical) signature, exactly {threshold}</legend>
        {t.memberAddrs.map((a, i) => (
          <label key={a} className="row">
            <input type="checkbox" checked={signers.includes(i)} onChange={(e) => setSigners(e.target.checked ? [...signers, i].sort() : signers.filter((s) => s !== i))} />
            <span className="mono">{i + 1}. {a}</span>
          </label>
        ))}
      </fieldset>
      <label className="row">
        <input type="checkbox" checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
        <span>Seal it. Only the members' phones can read it (QoreSeal, ML-KEM-1024). The relay stores scrambled data.</span>
      </label>
      {err && <p className="bad">{err}</p>}
      <button disabled={busy} onClick={create}>{busy ? "Creating…" : "Create proposal"}</button>
    </section>
  );
}

function ProposalList({ t, relay, onOpen }: { t: Treasury; relay: RelayClient; onOpen: (id: string) => void }) {
  const [list, setList] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { relay.list(t.address).then(setList, (e) => setErr(e.message)); }, [t]);
  return (
    <section>
      <h2>Proposals</h2>
      {err && <p className="bad">Relay: {err}</p>}
      {list?.length === 0 && <p className="muted">None yet.</p>}
      <table>
        <tbody>
          {list?.map((p) => (
            <tr key={p.id} onClick={() => onOpen(p.id)} className="click">
              <td>#{p.sequence}</td>
              <td>{p.title ?? readLocal(p.id)?.title ?? p.id.slice(0, 12)} {p.sealed && <span className="muted small">· sealed</span>}</td>
              <td>{p.broadcast ? (p.broadcast.code === 0 ? <span className="good">sent</span> : <span className="bad">failed</span>) : BigInt(p.sequence) < t.account.sequence ? <span className="muted">stale</span> : `${p.pq} PQ · ${p.classical} final`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ProposalPage({ id, relay, t, onBack }: { id: string; relay: RelayClient; t: Treasury | null; onBack: () => void }) {
  const [rec, setRec] = useState<RelayRecord | null>(null);
  const [qr, setQr] = useState("");
  const [err, setErr] = useState("");
  const [result, setResult] = useState<string>("");
  const link = `${EYE}/#/p/${id}`;

  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 320 }).then(setQr);
    let stop = false;
    const poll = async () => {
      while (!stop) {
        try { setRec(await relay.get(id)); } catch (e: any) { setErr(e.message); }
        await new Promise((r) => setTimeout(r, 3000));
      }
    };
    poll();
    return () => { stop = true; };
  }, [id]);

  const view = useMemo(() => {
    if (!rec) return null;
    const p: Proposal | null = rec.proposal ?? readLocal(id);
    if (!p || proposalId(p) !== id) return null;
    const s = summaryFromBytes(fromBase64(p.bodyBytes), fromBase64(p.authInfoBytes));
    return { p, s, english: s.messages.map(describeIntent), flags: assessRisk(s, p.treasury), fp: proposalFingerprint(p) };
  }, [rec?.id]);

  const broadcast = async () => {
    setErr("");
    setResult("Sending…");
    try {
      const b = await relay.broadcast(id);
      if (b.code !== 0) return setResult(`Refused by the chain: code ${b.code} ${b.rawLog ?? ""}`);
      setResult(`Accepted into the mempool: ${b.hash}. Waiting for a block…`);
      const c = new ChainSocket(DEFAULT_RPC_WS);
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        const tx = await txByHash(c, b.hash);
        if (tx) { setResult(tx.code === 0 ? `In block ${tx.height}. Code 0. ${b.hash}` : `Failed in block ${tx.height}: code ${tx.code} ${tx.log}`); break; }
      }
      c.close();
    } catch (e: any) {
      setErr(e.message);
      setResult("");
    }
  };

  if (!rec) return <section><button className="secondary" onClick={onBack}>← Back</button><p>{err || "Loading…"}</p></section>;
  const threshold = t?.members?.threshold ?? 2;
  const pqDone = Object.keys(rec.pq).map(Number);
  const finalDone = Object.keys(rec.classical).map(Number);
  const name = (i: number) => (t?.memberAddrs[i] ? `${i + 1}. ${t.memberAddrs[i].slice(0, 14)}…` : `member ${i + 1}`);
  const hash = rec.broadcast?.hash ?? result.match(/[0-9A-F]{64}/)?.[0];
  return (
    <section>
      <button className="secondary" onClick={onBack}>← Back</button>
      <h2>{view?.p.title ?? (rec.sealed ? "Sealed proposal" : "Proposal")} <span className="muted">· transaction #{rec.sequence ?? view?.p.sequence}</span></h2>
      {rec.sealed && <p className="good">Sealed with QoreSeal. Only the members' phones can read it.{view ? " This browser made it, so it shows you its own copy." : ""}</p>}
      <div className="split">
        <div>
          {view ? (
            <>
              <h3>What it does</h3>
              <ul>{view.english.map((e, i) => <li key={i}>{e}</li>)}</ul>
              {(() => { const it = parseIntentMemo(view.s.memo); return it ? (
                <p><strong>Intent Lock:</strong> "{it.sentence}". Member {it.proposer + 1} proposed it, so their phone signs first. Every phone checks the transaction against this sentence.</p>
              ) : null; })()}
              <p className="muted">Fee {view.s.fee.amount.map(formatCoin).join(" + ")} · gas {view.s.fee.gasLimit}</p>
              {view.flags.map((f, i) => <p key={i} className={f.level === "CRITICAL" ? "bad" : "warn"}><strong>{f.level}: {f.title}.</strong> {f.why}</p>)}
              <h3>Words every phone must show</h3>
              <p className="fingerprint">{view.fp.words.join(" ")}</p>
              <p className="muted small">Read these out to each other. If a phone shows different words, stop.</p>
            </>
          ) : (
            <p className="muted">This page cannot read what is proposed. Open it on a member's phone. The phone unseals it, checks it against the chain and shows the words to compare.</p>
          )}
          <h3>Signatures</h3>
          <p>Round 1, post-quantum (ML-DSA-87): {pqDone.length} of {threshold} {pqDone.length ? `(${pqDone.map(name).join(", ")})` : ""}</p>
          <p>Round 2, classical: {finalDone.length}{view ? ` of ${view.p.classicalSigners.length}` : ""} {rec.finalBody || rec.pqSlots ? (view ? `(needed from ${view.p.classicalSigners.map(name).join(", ")})` : "") : "(starts after round 1)"}</p>
          {rec.sealed && !hash && <p className="muted small">The last phone to sign sends it to the chain itself.</p>}
          {!rec.sealed && rec.txBytes && !rec.broadcast?.code && !hash && <button onClick={broadcast}>Broadcast to QoreChain</button>}
          {result && <p>{result}</p>}
          {hash && <p><a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">View on explorer</a></p>}
          {err && <p className="bad">{err}</p>}
        </div>
        <div className="qr">
          {qr && <img src={qr} alt="Proposal QR code for the Argus Eye app" />}
          <p className="small mono"><a href={link} target="_blank" rel="noreferrer">{link}</a></p>
          <p className="muted small">Scan with Argus Eye. The phone checks the bytes itself; this page is not trusted.</p>
        </div>
      </div>
    </section>
  );
}
