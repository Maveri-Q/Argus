// Argus dashboard: see the treasury, propose, collect signatures, broadcast.
// It holds no keys. Phones do all signing. It reads the chain directly (RPC WebSocket for QoreChain,
// EVM RPC for the vault), so it does not trust the relay for any number it shows.
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { XRayPage } from "./XRay.tsx";
import { Logo } from "./Logo.tsx";
import { NewTreasuryPage } from "./NewTreasury.tsx";
import { ProofPage } from "./Proof.tsx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { fromBase64, toHex, fromBech32, fromHex } from "@cosmjs/encoding";
import { pubkeyToAddress, encodeSecp256k1Pubkey } from "@cosmjs/amino";
import { sha256 } from "@noble/hashes/sha2.js";
import { crossvm, qorechainRegistry } from "@qorechain/sdk";
import { createPublicClient, http, defineChain, encodeFunctionData, parseAbi, isAddress, type Hex } from "viem";
import {
  ChainSocket, fetchAccount, fetchMemberSet, fetchBalances, RelayClient, buildProposal, proposalFingerprint,
  sealForMembers, proposalId, decodeMessage, intentSentence, intentMemo, parseIntentMemo,
  summaryFromBytes, describeIntent, assessRisk, formatCoin, txByHash, DEFAULT_RPC_WS, isSetup, checkedAlarms,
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
  const [creating, setCreating] = useState(location.hash === "#/new");
  const [proof, setProof] = useState(location.hash === "#/proof");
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
      setCreating(location.hash === "#/new");
      setProof(location.hash === "#/proof");
    };
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const go = (id: string | null) => (location.hash = id ? `#/p/${id}` : "");

  return (
    <>
    <div className="room" aria-hidden="true" />
    <header className="top">
      <a className="brand" href="#/" aria-label="Argus, home"><Logo /><span>Argus</span></a>
      <nav className="tabs">
        <a href="#/" className={xray || creating || proof ? "" : "on"}>Treasury</a>
        <a href="#/new" className={creating ? "on" : ""}>New treasury</a>
        <a href="#/xray" className={xray ? "on" : ""}>Safe X-Ray</a>
        <a href="#/proof" className={proof ? "on" : ""}>Proof</a>
      </nav>
      <LiveBlock />
    </header>
    <main>
      {proof ? <ProofPage chainId={CHAIN_ID} explorer={EXPLORER} current={treasuryAddr} /> : xray ? <XRayPage /> : creating ? <NewTreasuryPage relay={relay} eye={EYE} explorer={EXPLORER} onOpenTreasury={(a) => { setTreasuryAddr(a); go(null); }} /> : <>
      {err && <p className="bad box">{err}</p>}
      {open ? (
        <ProposalPage id={open} relay={relay} t={t} onBack={() => { go(null); setTick((x) => x + 1); }} />
      ) : (
        <>
          <div className="home">
            <Overview t={t} address={treasuryAddr} />
            <NewProposal t={t} relay={relay} onCreated={go} />
            <div className="side">
              <ProposalList t={t} relay={relay} onOpen={go} />
              {t && <Vault treasuryEvm={"0x" + toHex(fromBech32(t.address, 90).data)} />}
              <section className="pane how">
                <p className="lead">How a payment moves</p>
                <ol>
                  <li><strong>Someone proposes it here.</strong> The relay only passes it on. Sealed, it can't even read it.</li>
                  <li><strong>Each member's phone checks it.</strong> It reads the bytes itself, asks the chain, and only then signs with ML-DSA-87.</li>
                  <li><strong>2 of 3 signatures, and it goes.</strong> QoreChain checks every post-quantum signature again before anything moves.</li>
                </ol>
              </section>
            </div>
          </div>
          <details className="other">
            <summary>Look at another treasury</summary>
            <p className="small soft">
              {treasuryAddr === DEFAULT_TREASURY
                ? <>This treasury replaced the first one on 28 Nov, after bob lost his phone. alice and carol moved everything here with dave. <a href="#/" onClick={(e) => { e.preventDefault(); setTreasuryAddr(RETIRED_TREASURY); }}>See the first treasury and its history</a>.</>
                : treasuryAddr === RETIRED_TREASURY
                  ? <>The first treasury (alice, carol, bob). Retired on 28 Nov: bob lost his phone. <a href="#/" onClick={(e) => { e.preventDefault(); setTreasuryAddr(DEFAULT_TREASURY); }}>Back to the current treasury</a>.</>
                  : null}
            </p>
            <label>Treasury address<input value={treasuryAddr} onChange={(e) => setTreasuryAddr(e.target.value.trim())} spellCheck={false} /></label>
          </details>
        </>
      )}
      </>}
    </main>
    <footer className="foot small muted">Testnet {CHAIN_ID}. This page holds no keys. Phones do all the signing, and every number here is read from the chain.</footer>
    </>
  );
}


/** The live chain: the latest block, read straight from the node every few seconds. The dot pulses on each new one. */
function LiveBlock() {
  const [h, setH] = useState<string | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    let stop = false;
    const read = async () => {
      const c = new ChainSocket(DEFAULT_RPC_WS, 8000);
      try {
        const st = await c.call("status", {});
        if (!stop) { setH(String(st?.sync_info?.latest_block_height ?? "")); setDown(false); }
      } catch { if (!stop) setDown(true); } finally { c.close(); }
    };
    read();
    const id = setInterval(read, 6000);
    return () => { stop = true; clearInterval(id); };
  }, []);
  return (
    <span className={`live ${down ? "down" : h ? "" : "wait"}`} title="Read straight from the QoreChain testnet node">
      <i key={h ?? "none"} />
      {down ? "Chain unreachable" : h ? <>Block <span className="num">{Number(h).toLocaleString("en-US")}</span></> : "Connecting"}
    </span>
  );
}

/** "5.42 QOR" -> big number and unit. Several coins: the first one big, the rest under it. */
function Amount({ coins, lit }: { coins: { denom: string; amount: string }[]; lit: boolean }) {
  if (!lit) return <p className="amount" aria-label="Reading the balance">···<span>QOR</span></p>;
  const [first = "0 QOR", ...rest] = coins.map(formatCoin);
  const m = first.match(/^([\d.,]+)\s+(.+)$/);
  return (
    <>
      <p className={`amount ${lit ? "lit" : ""}`}>{m ? <>{m[1]}<span>{m[2]}</span></> : first}</p>
      {rest.length > 0 && <p className="soft small">and {rest.join(", ")}</p>}
    </>
  );
}

function Overview({ t, address }: { t: Treasury | null; address: string }) {
  const ms = t?.members;
  return (
    <section className="pane hero">
      <div className="balance">
        <p className="lead">In the treasury</p>
        <Amount coins={t?.balances ?? []} lit={Boolean(t)} />
        <p className="soft">{!t ? "Reading the chain…" : ms ? <>{ms.threshold} of {ms.publicKeys.length} members must sign, with ML-DSA-87 (post-quantum).</> : "No post-quantum member set registered."}</p>
        <a className="addr treasury" href={`${EXPLORER}/account/${address}`} target="_blank" rel="noreferrer">{address}</a>
        {t && <p className="muted small">Next transaction #{t.account.sequence.toString()}{ms ? ` · member set version ${ms.version}` : ""}</p>}
      </div>
      <div className="members">
        <p className="lead">Members</p>
        {!t && <p className="muted small">Reading the members from the chain…</p>}
        {t?.memberAddrs.map((a, i) => (
          <div className="member" key={a}>
            <i className="av">{i + 1}</i>
            <div>
              <a className="addr" href={`${EXPLORER}/account/${a}`} target="_blank" rel="noreferrer">{a}</a>
              <p className="muted small">{ms?.publicKeys[i]?.length ? <>Post-quantum key <span className="mono">{toHex(sha256(ms.publicKeys[i])).slice(0, 16)}…</span></> : <span className="bad">No post-quantum key</span>}</p>
            </div>
          </div>
        ))}
      </div>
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
    <section className="pane vault">
      <p className="lead">Contract the treasury owns</p>
      <h2>ArgusVault</h2>
      <p className="addr">{DEFAULT_VAULT}</p>
      {err && <p className="bad">{err}</p>}
      {!v && !err && <p className="muted small">Reading the contract…</p>}
      {v && (
        <dl className="facts">
          <dt>Owner</dt><dd>{String(v.owner).toLowerCase() === treasuryEvm.toLowerCase() ? "This treasury" : <span className="bad">Not this treasury</span>}</dd>
          {v.pendingOwner !== "0x0000000000000000000000000000000000000000" && <><dt>Pending owner</dt><dd className="bad addr">{v.pendingOwner}</dd></>}
          <dt>Paused</dt><dd>{v.paused ? "Yes" : "No"}</dd>
          <dt>Release limit</dt><dd>{v.limit.toString() === "0" ? "None" : v.limit.toString()}</dd>
          <dt>Note</dt><dd>“{v.note}”</dd>
        </dl>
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

function NewProposal({ t, relay, onCreated }: { t: Treasury | null; relay: RelayClient; onCreated: (id: string) => void }) {
  if (!t) return <section className="pane propose"><p className="lead">New proposal</p><p className="muted small">Waiting for the chain…</p></section>;
  return <NewProposalForm t={t} relay={relay} onCreated={onCreated} />;
}

function NewProposalForm({ t, relay, onCreated }: { t: Treasury; relay: RelayClient; onCreated: (id: string) => void }) {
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
    <section className="pane propose">
      <p className="lead">New proposal</p>
      <h2>What should the treasury do?</h2>
      <div className="seg" role="tablist">
        {(["send", "note", "pause", "unpause", "limit"] as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={k === kind} className={k === kind ? "on" : ""} onClick={() => setKind(k)}>
            {{ send: "Send QOR", note: "Vault note", pause: "Pause vault", unpause: "Unpause vault", limit: "Release limit" }[k]}
          </button>
        ))}
      </div>
      {kind === "send" && (
        <div className="two">
          <label>To<input value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="qor1…" spellCheck={false} /></label>
          <label>Amount (QOR)<input value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" /></label>
        </div>
      )}
      {(kind === "note" || kind === "limit") && <label>{kind === "note" ? "Note text" : "Limit (token units, 0 = none)"}<input value={text} onChange={(e) => setText(e.target.value)} /></label>}
      <label>Proposed by (this member's phone confirms the intent first)
        <select value={proposer} onChange={(e) => setProposer(Number(e.target.value))}>
          {t.memberAddrs.map((a, i) => <option key={a} value={i}>Member {i + 1}: {a.slice(0, 16)}…</option>)}
        </select>
      </label>
      <fieldset>
        <legend>Who gives the final (classical) signature: exactly {threshold}</legend>
        {t.memberAddrs.map((a, i) => (
          <label key={a} className={`pick ${signers.includes(i) ? "on" : ""}`}>
            <input type="checkbox" checked={signers.includes(i)} onChange={(e) => setSigners(e.target.checked ? [...signers, i].sort() : signers.filter((s) => s !== i))} />
            <i className="av">{i + 1}</i>
            <span className="addr">{a}</span>
          </label>
        ))}
      </fieldset>
      <label className={`pick seal ${sealed ? "on" : ""}`}>
        <input type="checkbox" checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
        <span><strong>Seal it.</strong> Only the members' phones can read it (QoreSeal, ML-KEM-1024). The relay stores scrambled data.</span>
      </label>
      {err && <p className="bad">{err}</p>}
      <button className="primary" disabled={busy} onClick={create}>{busy ? "Creating…" : "Create proposal"}</button>
    </section>
  );
}

function ProposalList({ t, relay, onOpen }: { t: Treasury | null; relay: RelayClient; onOpen: (id: string) => void }) {
  const [list, setList] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { if (t) relay.list(t.address).then(setList, (e) => setErr(e.message)); }, [t]);
  return (
    <section className="pane list">
      <p className="lead">Proposals</p>
      {err && <p className="bad small">The relay didn't answer: {err}</p>}
      {(!t || (!list && !err)) && <p className="muted small">Loading…</p>}
      {list?.length === 0 && <p className="muted small">None yet. Create one and it shows up here.</p>}
      <ul className="rows">
        {t && list?.map((p) => {
          const state = p.broadcast ? (p.broadcast.code === 0 ? "sent" : "failed") : BigInt(p.sequence) < t.account.sequence ? "stale" : "open";
          return (
            <li key={p.id}>
              <button className="row" onClick={() => onOpen(p.id)}>
                <span className="seq">#{p.sequence}</span>
                <span className="what">{p.title ?? readLocal(p.id)?.title ?? (p.sealed ? "Sealed proposal" : p.id.slice(0, 12))}{p.sealed && <span className="tag">sealed</span>}{p.alarms > 0 && <span className="tag alarm">alarm</span>}</span>
                <span className={`state ${state}`}>{state === "open" ? `${p.pq} PQ · ${p.classical} final` : state === "sent" ? "Sent" : state === "failed" ? "Failed" : "Old"}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ProposalPage({ id, relay, t: openTreasury, onBack }: { id: string; relay: RelayClient; t: Treasury | null; onBack: () => void }) {
  const [rec, setRec] = useState<RelayRecord | null>(null);
  // Names, threshold and member count come from the proposal's own treasury, which may not be the one open on the page.
  const [t, setT] = useState<Treasury | null>(null);
  useEffect(() => {
    if (!rec?.treasury) return;
    if (openTreasury?.address === rec.treasury) setT(openTreasury);
    else loadTreasury(rec.treasury).then(setT, () => setT(null));
  }, [rec?.treasury, openTreasury?.address]);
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

  if (!rec) return <section className="proposal"><button className="link" onClick={onBack}>Back to the treasury</button><p className="soft">{err || "Loading the proposal…"}</p></section>;
  if (isSetup(rec.proposal))
    return (
      <section className="proposal">
        <button className="link" onClick={onBack}>Back to the treasury</button>
        <div className="ptop"><h1>Treasury setup</h1><p className="soft">Registers every member's post-quantum key. Members sign it in Argus Eye.</p></div>
        <div className="pane">
          <p>{Object.keys(rec.classical).length} of {rec.proposal.classicalSigners.length} signatures.</p>
          {rec.broadcast && <p className={rec.broadcast.code === 0 ? "done" : "bad"}>{rec.broadcast.code === 0 ? "On chain. " : "Failed. "}<a href={`${EXPLORER}/tx/${rec.broadcast.hash}`} target="_blank" rel="noreferrer">See it on the explorer</a></p>}
          <a className="addr" href={link} target="_blank" rel="noreferrer">{link}</a>
        </div>
      </section>
    );
  const threshold = t?.members?.threshold ?? 2;
  const pqDone = Object.keys(rec.pq).map(Number);
  const finalDone = Object.keys(rec.classical).map(Number);
  const name = (i: number) => (t?.memberAddrs[i] ? `${i + 1}. ${t.memberAddrs[i].slice(0, 14)}…` : `member ${i + 1}`);
  const hash = rec.broadcast?.hash ?? result.match(/[0-9A-F]{64}/)?.[0];
  const it = view ? parseIntentMemo(view.s.memo) : null;
  const pay = it ? parsePay(it.sentence) : null;
  const members = t?.memberAddrs.length ?? 3;
  const sent = Boolean(hash) && (rec.broadcast ? rec.broadcast.code === 0 : /^In block/.test(result));
  // Team Tamper Alarm: only alarms this page checked itself against the member keys on chain are shown.
  const alarms = t?.members ? checkedAlarms(rec, t.members.publicKeys, rec.treasury) : [];
  const unchecked = t?.members ? Object.keys(rec.alarms ?? {}).length - alarms.length : 0;
  return (
    <section className="proposal">
      <button className="link" onClick={onBack}>Back to the treasury</button>
      <div className="ptop">
        <h1>{view?.p.title ?? (rec.sealed ? "Sealed proposal" : "Proposal")}</h1>
        <p className="soft">Transaction #{rec.sequence ?? view?.p.sequence}{rec.sealed ? " · sealed with QoreSeal, only the members' phones can read it" : ""}</p>
      </div>
      {alarms.length > 0 && (
        <div className="alarm-banner" role="alert">
          <p className="atitle">Tamper alarm: {alarms.length === 1 ? `member ${alarms[0].slot + 1}'s phone` : `${alarms.length} members' phones`} refused this payment as changed.</p>
          {alarms.map((a) => <p key={a.slot} className="small">Member {a.slot + 1} ({a.reporter.slice(0, 12)}…), {new Date(a.createdAt).toUTCString().slice(5, 22)} UTC: {a.reasons[0]}</p>)}
          <p className="small soft">This page checked each alarm's ML-DSA-87 signature against that member's key on chain. The relay cannot fake one. Do not send this payment.</p>
        </div>
      )}
      {unchecked > 0 && <p className="small soft">{unchecked} alarm{unchecked > 1 ? "s" : ""} from the relay did not check out against the keys on chain, so {unchecked > 1 ? "they are" : "it is"} not shown.</p>}
      <div className="pgrid">
        <div className={`pane what ${sent ? "lit" : ""}`}>
          {view ? (
            <>
              <p className="lead">{it ? `Member ${it.proposer + 1} wrote` : "What it does"}</p>
              {pay ? (
                <>
                  <p className={`amount ${sent ? "lit" : ""}`}>{pay.amount}<span>{pay.unit}</span></p>
                  <p className="to">to</p>
                  <p className="addr">{pay.to}</p>
                </>
              ) : it ? <p className="claim">{it.sentence}</p> : <ul className="facts-list">{view.english.map((e, i) => <li key={i}>{e}</li>)}</ul>}
              {it && <p className="soft small">This is the Intent Lock. Member {it.proposer + 1}'s phone signs it first, and every phone checks the transaction against it.</p>}
              <p className="muted small">Fee {view.s.fee.amount.map(formatCoin).join(" + ") || "0 QOR"} · gas {view.s.fee.gasLimit}{rec.sealed ? " · this browser made it, so it shows its own copy" : ""}</p>
              {view.flags.map((f, i) => <p key={i} className={`flag ${f.level === "CRITICAL" ? "bad" : "warn"}`}><strong>{f.level}: {f.title}.</strong> {f.why}</p>)}
            </>
          ) : (
            <>
              <p className="lead">Sealed</p>
              <p className="claim">Only the members' phones can read this.</p>
              <p className="soft small">Open it on a member's phone. The phone unseals it, checks it against the chain and shows the words to compare.</p>
            </>
          )}
        </div>

        <div className="pane sigs">
          <p className="lead">Signatures</p>
          <div className="round">
            <Dots total={members} done={pqDone} />
            <div><p><strong>Round 1, post-quantum</strong></p><p className="soft small">{pqDone.length} of {threshold} with ML-DSA-87{pqDone.length ? ` · ${pqDone.map(name).join(", ")}` : ""}</p></div>
          </div>
          <div className="round">
            <Dots total={members} done={finalDone} />
            <div><p><strong>Round 2, classical</strong></p><p className="soft small">{finalDone.length}{view ? ` of ${view.p.classicalSigners.length}` : ""} {rec.finalBody || rec.pqSlots ? (view ? `· needed from ${view.p.classicalSigners.map(name).join(", ")}` : "") : "· starts after round 1"}</p></div>
          </div>
          {rec.sealed && !hash && <p className="muted small">The last phone to sign sends it to the chain itself.</p>}
          {!rec.sealed && rec.txBytes && !rec.broadcast?.code && !hash && <button className="primary" onClick={broadcast}>Send to QoreChain</button>}
          {result && <p className="small soft">{result}</p>}
          {hash && <p className={sent ? "done" : ""}>{sent ? "On chain. " : ""}<a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">See it on the explorer</a></p>}
          {err && <p className="bad small">{err}</p>}
        </div>

        <div className="pane qr">
          <p className="lead">Scan with Argus Eye</p>
          {qr && <img src={qr} alt="QR code that opens this proposal in Argus Eye" />}
          {view && <><p className="muted small">Every phone must show these 4 words</p><p className="words4">{view.fp.words.map((w) => <span key={w}>{w}</span>)}</p></>}
          <a className="addr" href={link} target="_blank" rel="noreferrer">{link}</a>
          <p className="muted small">The phone checks the bytes itself. This page is not trusted.</p>
        </div>
      </div>
    </section>
  );
}

/** Who has signed, as small circles that fill (and light up once) as signatures arrive. */
function Dots({ total, done }: { total: number; done: number[] }) {
  return (
    <span className="dots" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => <i key={`${i}-${done.includes(i)}`} className={done.includes(i) ? "in" : ""}>{i + 1}</i>)}
    </span>
  );
}

/** "Pay 0.01 QOR to qor1…" -> its parts. Anything else is shown as the sentence. */
function parsePay(s: string): { amount: string; unit: string; to: string } | null {
  const m = s.match(/^Pay (\d+(?:\.\d+)?) (\S+) to (qor1[0-9a-z]{38,}|0x[0-9a-fA-F]{40})$/);
  return m ? { amount: m[1], unit: m[2], to: m[3] } : null;
}
