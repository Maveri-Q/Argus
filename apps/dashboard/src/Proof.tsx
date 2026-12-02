// Check it yourself: this browser downloads every transaction the treasury ever signed, straight from QoreChain,
// and verifies every ML-DSA-87 signature itself. No Argus server is asked. Same check as `npm run verify`.
import { useRef, useState } from "react";
import { ChainSocket, DEFAULT_RPC_WS, proveTreasury, type ProofRow } from "@argus/core";

const CHOICES = [
  { address: "qor1s83yl4rzxwky3fuv8spk8qz9csrtqufg37h2mz", label: "Current treasury" },
  { address: "qor10jdehlgjksh24eq03lhtfmz50cvlmxxvs3rxhg", label: "First treasury (retired 28 Nov)" },
];

export function ProofPage({ chainId, explorer, current }: { chainId: string; explorer: string; current: string }) {
  const choices = CHOICES.some((c) => c.address === current) ? CHOICES : [{ address: current, label: "The open treasury" }, ...CHOICES];
  const [addr, setAddr] = useState(choices[0].address);
  const [rows, setRows] = useState<ProofRow[]>([]);
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [err, setErr] = useState("");
  const [total, setTotal] = useState<number | null>(null);
  const [ms, setMs] = useState(0);
  const runId = useRef(0);

  const run = async () => {
    const id = ++runId.current;
    setRows([]); setErr(""); setTotal(null); setState("running");
    const c = new ChainSocket(DEFAULT_RPC_WS);
    const t0 = performance.now();
    try {
      const r = await proveTreasury(c, chainId, addr, (row) => { if (id === runId.current) setRows((x) => [...x, row]); });
      if (id !== runId.current) return;
      setTotal(Number(r.nextSequence));
      setMs(performance.now() - t0);
      setState("done");
    } catch (e: any) {
      if (id === runId.current) { setErr(e.message); setState("error"); }
    } finally {
      c.close();
    }
  };

  const sigs = rows.reduce((n, r) => n + r.verified, 0);
  const bad = rows.filter((r) => r.problems.length);
  const pqTxs = rows.filter((r) => r.kind === "pq").length;
  return (
    <div className="proof">
      <div className="xhead">
        <h1>Check it yourself</h1>
        <p className="soft">Your browser downloads every transaction this treasury ever signed, straight from QoreChain. Then it checks each
          post-quantum (ML-DSA-87) signature itself, against the member keys on chain. No Argus server is asked. It is the same check
          as <span className="mono">npm run verify</span>.</p>
      </div>
      <section className="pane tool">
        <div className="seg">
          {choices.map((c) => <button key={c.address} className={addr === c.address ? "on" : ""} disabled={state === "running"} onClick={() => { setAddr(c.address); setRows([]); setState("idle"); }}>{c.label}</button>)}
        </div>
        <p className="addr mono">{addr}</p>
        <button className="primary" disabled={state === "running"} onClick={run}>{state === "running" ? "Checking…" : state === "done" ? "Check again" : "Check every signature"}</button>

        {(state !== "idle" || rows.length > 0) && (
          <div className={`tally-big ${state === "done" && !bad.length ? "ok" : bad.length ? "bad" : ""}`} aria-live="polite">
            <span className="num">{sigs}</span>
            <span className="soft">
              {state === "done"
                ? bad.length
                  ? `signatures check out. ${bad.length} transaction${bad.length > 1 ? "s have" : " has"} a problem: see below.`
                  : `of ${sigs} post-quantum signatures check out, in ${pqTxs} payments and calls. Checked in this browser in ${(ms / 1000).toFixed(1)} s.`
                : `post-quantum signatures checked so far${total ? ` of ${total} transactions` : ""}…`}
            </span>
          </div>
        )}
        {err && <p className="bad">{err} Try again: the public node sometimes drops a connection.</p>}

        {rows.length > 0 && (
          <ol className="proof-rows">
            {rows.map((r) => (
              <li key={r.sequence} className={r.problems.length ? "bad" : "ok"}>
                <span className="seq">#{r.sequence}</span>
                <span className="body">
                  <span className="what">{r.what || "Unknown transaction"}</span>
                  {r.problems.length
                    ? r.problems.map((p, i) => <span key={i} className="res bad">{p}</span>)
                    : r.kind === "pq"
                      ? <span className="res good">✓ {r.verified} ML-DSA-87 signatures verified: members {r.signers.map((s) => s + 1).join(" and ")}</span>
                      : <span className="res soft">Setup: this registers the post-quantum member set, so no member keys exist to sign it yet. Classical multisig only.</span>}
                  {r.intent && <span className="res soft">{r.intent}</span>}
                </span>
                {r.hash && <a className="tx small" href={`${explorer}/tx/${r.hash}`} target="_blank" rel="noreferrer">{r.hash.slice(0, 8)}…</a>}
              </li>
            ))}
          </ol>
        )}

        <details className="small">
          <summary>How it works, and what it does not prove</summary>
          <p>The chain tags each transaction with the treasury's address and its transaction number. This page asks for every number from 0 to
            the next one, so it finds every transaction the treasury signed, with no list from us. For each one it rebuilds the exact bytes the
            members signed, the way the chain does, and verifies each ML-DSA-87 signature in your browser.</p>
          <p>It trusts the QoreChain public node to send the real blocks. The member keys are the ones on chain now. Argus treasuries never change
            their members (a lost phone means a new treasury), so a changed key would show here as a signature that fails.</p>
        </details>
      </section>
    </div>
  );
}
