// Safe X-Ray + Hack Replay. Paste any Ethereum Safe transaction and see what it really does.
// The replay cards use the real attack transactions, with bytes fetched from mainnet (fixtures/hacks).
import { useState } from "react";
import { xraySafeTx, safeTxFromCalldata, parseTrustedList, KNOWN_AUTOMATION, VERDICT_TEXT, type SafeTx, type XRay } from "@argus/core";

const LIST_KEY = "argus-trusted-list";
const loadList = () => { try { return localStorage.getItem(LIST_KEY) ?? ""; } catch { return ""; } };
const saveList = (t: string) => { try { localStorage.setItem(LIST_KEY, t); } catch { /* private mode */ } };
import bybit from "../../../fixtures/hacks/bybit-2025-02-21.json";
import wazirx from "../../../fixtures/hacks/wazirx-2024-07-18.json";
import radiantArb from "../../../fixtures/hacks/radiant-2024-10-16-arbitrum.json";
import radiantBsc from "../../../fixtures/hacks/radiant-2024-10-16-bsc.json";

const HACKS = [bybit, wazirx, radiantArb, radiantBsc] as const;
const EXPLORERS: Record<string, string> = { ethereum: "https://etherscan.io", arbitrum: "https://arbiscan.io", bsc: "https://bscscan.com" };

function Result({ x }: { x: XRay }) {
  const cls = x.verdict === "DO NOT SIGN" || x.verdict === "REVIEW" ? "bad" : x.verdict === "CHECK CAREFULLY" ? "warn" : "good";
  const [head, ...tail] = VERDICT_TEXT[x.verdict].split(": ");
  return (
    <div className={`verdict ${cls}`}>
      <p className="vtitle">{head}</p>
      {tail.length > 0 && <p className="vwhy">{tail.join(": ")}</p>}
      <ul className="bytes">{x.english.map((e, i) => <li key={i} className="mono">{e}</li>)}</ul>
      {x.flags.map((f, i) => (
        <p key={i} className={`flag ${f.level === "CRITICAL" ? "bad" : "warn"}`}><strong>{f.level}: {f.title}.</strong> {f.why}</p>
      ))}
    </div>
  );
}

function HackCard({ h }: { h: (typeof HACKS)[number] }) {
  const ex = EXPLORERS[h.chain];
  return (
    <section className="pane hack">
      <p className="lead">{h.tx.time.slice(0, 10)} · {h.chain}</p>
      <h3>{h.name}</h3>
      <p className="lost">Lost {h.loss} <a className="small" href={h.lossSource} target="_blank" rel="noreferrer">(rekt.news)</a></p>
      <p className="saw"><span className="muted small">What the signers saw</span>{h.shown}</p>
      {h.safeTransactions.map((t, i) => (
        <div key={i}>
          <p className="muted small">What they actually signed (Safe <span className="addr">{t.safe}</span>)</p>
          <Result x={xraySafeTx(t)} />
        </div>
      ))}
      <p className="small links">
        <a href={`${ex}/tx/${h.hash}`} target="_blank" rel="noreferrer">Transaction on {h.chain}</a>
        {h.sources.filter((s) => !s.startsWith(ex)).map((s) => <span key={s}> · <a href={s} target="_blank" rel="noreferrer">{new URL(s).hostname}</a></span>)}
      </p>
    </section>
  );
}

export function XRayPage() {
  const [mode, setMode] = useState<"calldata" | "fields">("calldata");
  const [calldata, setCalldata] = useState("");
  const [f, setF] = useState({ to: "", value: "0", data: "0x", operation: "0" });
  const [safe, setSafe] = useState("");
  const [book, setBookState] = useState(loadList);
  const setBook = (t: string) => { setBookState(t); saveList(t); };
  const list = parseTrustedList(book);
  const [x, setX] = useState<XRay | null>(null);
  const [err, setErr] = useState("");

  const run = () => {
    setErr("");
    setX(null);
    try {
      const addr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s.trim());
      if (safe && !addr(safe)) throw new Error("The Safe address must be 0x followed by 40 hex characters.");
      let tx: SafeTx;
      if (mode === "calldata") {
        if (!calldata.trim().startsWith("0x6a761202")) throw new Error("Paste the input data of an execTransaction call. It starts with 0x6a761202.");
        tx = safeTxFromCalldata(calldata, safe || undefined);
      } else {
        if (!addr(f.to)) throw new Error("To must be an address: 0x followed by 40 hex characters.");
        if (!/^\d+$/.test(f.value)) throw new Error("Value is a whole number of wei.");
        if (!/^0x([0-9a-fA-F]{2})*$/.test(f.data.trim())) throw new Error("Data must be hex starting with 0x.");
        tx = { safe: safe || undefined, to: f.to.trim(), value: f.value, data: f.data.trim(), operation: Number(f.operation) };
      }
      const addressBook = list.entries.map((e) => e.address);
      setX(xraySafeTx(tx, addressBook));
    } catch (e: any) {
      setErr(e.shortMessage ?? e.message);
    }
  };

  return (
    <div className="xray">
      <div className="xhead">
        <h1>Safe X-Ray</h1>
        <p className="soft">Paste an Ethereum Safe transaction. Argus reads the real bytes, not what a website says they are. The rules are fixed code, the same ones the Argus phone uses.</p>
      </div>
      <section className="pane tool">
        <div className="toolgrid"><div>
        <div className="seg">
          <button className={mode === "calldata" ? "on" : ""} onClick={() => setMode("calldata")}>execTransaction input data</button>
          <button className={mode === "fields" ? "on" : ""} onClick={() => setMode("fields")}>Safe transaction fields</button>
        </div>
        {mode === "calldata" ? (
          <label>Input data (from Etherscan, "Input Data", view as original)<textarea rows={5} value={calldata} onChange={(e) => setCalldata(e.target.value)} placeholder="0x6a761202…" spellCheck={false} /></label>
        ) : (
          <>
            <label>To<input value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} placeholder="0x…" /></label>
            <label>Value (wei)<input value={f.value} onChange={(e) => setF({ ...f, value: e.target.value.trim() })} /></label>
            <label>Data<textarea rows={3} value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} spellCheck={false} /></label>
            <label>Operation
              <select value={f.operation} onChange={(e) => setF({ ...f, operation: e.target.value })}>
                <option value="0">0 = call</option>
                <option value="1">1 = delegatecall</option>
              </select>
            </label>
          </>
        )}
        <label>Safe address (optional)<input value={safe} onChange={(e) => setSafe(e.target.value.trim())} placeholder="0x…" /></label>
        <button className="primary" onClick={run}>X-Ray it</button>
        {err && <p className="bad">{err}</p>}
        {x && <Result x={x} />}
        </div>
        <aside>
        <details open={!book}>
          <summary>Your team's trusted list ({list.entries.length} {list.entries.length === 1 ? "address" : "addresses"})</summary>
          <p className="small">Set this up once. Add your own wallets, the people you pay and the contracts you use. One per line: the address, then a name.
            It is saved in this browser only.</p>
          <textarea rows={4} value={book} onChange={(e) => setBook(e.target.value)} spellCheck={false} placeholder={"0x1234…abcd Treasury ops wallet\n0xabcd…1234 Payroll contract"} />
          {list.problems.map((p, i) => <p key={i} className="bad small">{p}</p>)}
          <p className="small">What the list changes: payments and calls to these addresses lose the "not in your list" note, and adding or swapping in an owner from the list becomes
            CHECK CAREFULLY instead of REVIEW. It never clears a delegatecall into an unknown contract, a threshold change, or a drop to one signer. A hacked browser could edit this list, so the phone checks stay the real defence.</p>
          <p className="small"><strong>Built in (checked by us, with sources):</strong></p>
          <ul className="small">
            {Object.entries(KNOWN_AUTOMATION).map(([a, k]) => (
              <li key={a}><span className="mono">{a}</span>: {k.name} v{k.version}, only {Object.values(k.selectors).map((x) => x.split("(")[0]).join(", ")}. Checked {k.checked} against {k.sources.map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer">{i ? " and Etherscan" : "DeFi Saver's own address list"}</a>)}.</li>
            ))}
            <li>Safe's own official libraries (MultiSend, SignMessageLib, CreateCall, migrations), from safe-global/safe-deployments.</li>
          </ul>
        </details>
        </aside></div>
      </section>

      <div className="xhead replay">
        <h1>Hack Replay</h1>
        <p className="soft">The real transactions behind three of the biggest multisig hacks. Each time, the signers' screens showed something harmless. Here is what Argus says about the bytes they actually signed.</p>
        <p className="score"><span className="num">{HACKS.filter((h) => h.safeTransactions.every((t) => xraySafeTx(t).verdict === "DO NOT SIGN")).length} of {HACKS.length}</span> real attack transactions get DO NOT SIGN.</p>
      </div>
      <div className="hacks">{HACKS.map((h) => <HackCard key={h.id} h={h} />)}</div>
    </div>
  );
}
