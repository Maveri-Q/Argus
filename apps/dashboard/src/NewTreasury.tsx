// New treasury: the organiser makes an invite link, members add themselves from Argus Eye, and the organiser closes
// the list. This page holds no keys. It only shows progress, and it rebuilds the treasury from the chain like the
// phones do (packages/argus-core/src/setup.ts). The phones do the funding and the signing.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  ChainSocket, RelayClient, fetchMemberOnChain, planTreasury, fetchBalances, fetchMemberSet, isSetup, DEFAULT_RPC_WS,
  SETUP_MIN_FUNDING_UQOR, type Room, type MemberOnChain,
} from "@argus/core";

const ROOMS_KEY = "argus-dash-invites";
type Saved = { id: string; key: string; createdAt: string };
const loadSaved = (): Saved[] => { try { return JSON.parse(localStorage.getItem(ROOMS_KEY) ?? "[]"); } catch { return []; } };
const save = (s: Saved[]) => { try { localStorage.setItem(ROOMS_KEY, JSON.stringify(s.slice(0, 20))); } catch { /* private mode */ } };
const qor = (u: bigint) => `${(Number(u) / 1e6).toFixed(2)} QOR`;

interface Progress { members: MemberOnChain[]; problems: string[]; balance: bigint; setup: { id: string; signed: number; needed: number } | null; done: boolean; doneHash?: string }

export function NewTreasuryPage({ relay, eye, explorer, onOpenTreasury }: { relay: RelayClient; eye: string; explorer: string; onOpenTreasury: (t: string) => void }) {
  const [saved, setSaved] = useState<Saved[]>(loadSaved());
  const [current, setCurrent] = useState<Saved | null>(saved[0] ?? null);
  const [room, setRoom] = useState<Room | null>(null);
  const [joined, setJoined] = useState<MemberOnChain[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [threshold, setThreshold] = useState(2);
  const [qr, setQr] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const link = current ? `${eye}/#/room/${current.id}` : "";

  useEffect(() => { if (link) QRCode.toDataURL(link, { margin: 1, width: 320 }).then(setQr); }, [link]);

  // Poll the invite and the chain. The address and every key come from the chain, not the relay.
  useEffect(() => {
    if (!current) return;
    let stop = false;
    const c = new ChainSocket(DEFAULT_RPC_WS);
    (async () => {
      try {
        const r = await relay.room(current.id);
        if (stop) return;
        setRoom(r);
        if (!r.plan) setJoined(await Promise.all(r.members.map((a) => fetchMemberOnChain(c, a))));
        else {
          const members = await Promise.all(r.plan.members.map((a) => fetchMemberOnChain(c, a)));
          const plan = planTreasury(members, r.plan.threshold);
          const problems = [...plan.problems];
          if (plan.key && plan.key.address !== r.plan.treasury) problems.push("The relay's address does not match the members' keys on chain.");
          const [bal, ms] = await Promise.all([fetchBalances(c, r.plan.treasury), fetchMemberSet(c, r.plan.treasury)]);
          let setup: Progress["setup"] = null, doneHash: string | undefined;
          for (const p of (await relay.list(r.plan.treasury).catch(() => [])).slice(0, 10)) {
            const rec = await relay.get(p.id).catch(() => null);
            if (!rec || !isSetup(rec.proposal)) continue;
            if (rec.broadcast?.code === 0) doneHash = rec.broadcast.hash;
            if (!setup && !rec.broadcast) setup = { id: p.id, signed: Object.keys(rec.classical).length, needed: rec.proposal.classicalSigners.length };
          }
          if (!stop) setProgress({ members, problems, balance: BigInt(bal.find((b) => b.denom === "uqor")?.amount ?? "0"), setup, done: Boolean(ms), doneHash });
        }
        if (!stop) setErr("");
      } catch (e: any) {
        if (!stop) setErr(e.message);
      } finally {
        c.close();
      }
    })();
    const t = setTimeout(() => !stop && setTick((x) => x + 1), 4000);
    return () => { stop = true; clearTimeout(t); };
  }, [current?.id, tick]);

  const make = async () => {
    setBusy(true);
    setErr("");
    try {
      const { id, key } = await relay.createRoom();
      const s = { id, key, createdAt: new Date().toISOString() };
      const next = [s, ...saved];
      save(next);
      setSaved(next);
      setRoom(null);
      setProgress(null);
      setJoined([]);
      setCurrent(s);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const close = async () => {
    if (!current) return;
    setBusy(true);
    setErr("");
    try {
      setRoom(await relay.closeRoom(current.id, current.key, threshold));
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = () => navigator.clipboard?.writeText(link).catch(() => {});

  const ready = joined.filter((m) => !m.problem);
  const n = room?.members.length ?? 0;
  useEffect(() => { if (threshold > Math.max(n, 2)) setThreshold(Math.max(n, 2)); }, [n]);

  if (!current)
    return (
      <section className="proposal">
        <div className="ptop"><h1>New treasury</h1><p className="soft">Make a shared treasury with friends. No one has to send anyone their address.</p></div>
        <div className="pane">
          <p className="lead">How it works</p>
          <ol className="steps">
            <li><strong>You make an invite link here</strong> and send it to the members.</li>
            <li><strong>Each member opens it in Argus Eye</strong> and taps "Add me". Their phone signs with its post-quantum key, so no one can add a stranger.</li>
            <li><strong>You close the list</strong> and pick how many signatures a payment needs.</li>
            <li><strong>A member's phone sends it its first QOR and starts the setup.</strong> The members sign, and the chain registers everyone's post-quantum key.</li>
          </ol>
          <button className="primary" disabled={busy} onClick={make}>{busy ? "Making…" : "Make an invite link"}</button>
          {err && <p className="bad small">{err}</p>}
        </div>
      </section>
    );

  const plan = room?.plan;
  return (
    <section className="proposal">
      <div className="ptop">
        <h1>New treasury</h1>
        <p className="soft">Invite made {new Date(current.createdAt).toLocaleString()}. {saved.length > 1 && <button className="link" onClick={() => { const i = saved.findIndex((s) => s.id === current.id); setCurrent(saved[(i + 1) % saved.length]); setRoom(null); setProgress(null); }}>Show an older invite</button>}</p>
      </div>
      <div className="pgrid">
        <div className="pane what">
          {!plan && (
            <>
              <p className="lead">Who has joined</p>
              {n === 0 && <p className="muted small">No one yet. Send the link to each member. This page updates by itself.</p>}
              <ul className="facts-list">
                {joined.map((m) => <li key={m.address}><span className="mono small">{m.address}</span> {m.problem ? <span className="bad small">{m.problem}</span> : <span className="small soft">keys on chain</span>}</li>)}
              </ul>
              {n >= 2 && (
                <>
                  <label>Signatures needed for each payment
                    <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))}>
                      {Array.from({ length: n - 1 }, (_, i) => i + 2).map((k) => <option key={k} value={k}>{k} of {n}</option>)}
                    </select>
                  </label>
                  <p className="muted small">After you close the list, no one else can join. A new member later means a new treasury.</p>
                  <button className="primary" disabled={busy || ready.length !== n} onClick={close}>{busy ? "Closing…" : `Close the list and make a ${threshold}-of-${n} treasury`}</button>
                </>
              )}
              {n === 1 && <p className="muted small">A treasury needs at least 2 members.</p>}
            </>
          )}
          {plan && progress && (
            <>
              <p className="lead">{plan.threshold} of {plan.members.length} treasury</p>
              <p className="addr mono">{plan.treasury}</p>
              {progress.problems.map((p) => <p key={p} className="bad small">{p}</p>)}
              <ol className="steps">
                <li className={progress.balance >= SETUP_MIN_FUNDING_UQOR || progress.done ? "ok" : ""}>
                  <strong>First QOR.</strong> {progress.done || progress.balance >= SETUP_MIN_FUNDING_UQOR ? `It holds ${qor(progress.balance)}.` : "Any member opens the invite on their phone and taps \"Send 0.50 QOR\"."}
                </li>
                <li className={progress.done ? "ok" : ""}>
                  <strong>Setup.</strong> {progress.done ? "Every member's post-quantum key is registered on chain." : progress.setup ? `${progress.setup.signed} of ${progress.setup.needed} signatures. The members sign on their phones.` : "A member starts it from the invite on their phone."}
                  {progress.doneHash && <> <a href={`${explorer}/tx/${progress.doneHash}`} target="_blank" rel="noreferrer">See it on the explorer</a></>}
                </li>
              </ol>
              {progress.done && <button className="primary" onClick={() => onOpenTreasury(plan.treasury)}>Open this treasury</button>}
            </>
          )}
          {plan && !progress && <p className="soft small">Reading the chain…</p>}
          {err && <p className="bad small">{err}</p>}
        </div>
        <div className="pane qr">
          <p className="lead">Invite link</p>
          {qr && <img src={qr} alt="QR code that opens this invite in Argus Eye" />}
          <a className="addr" href={link} target="_blank" rel="noreferrer">{link}</a>
          <button onClick={copy}>Copy the link</button>
          <p className="muted small">Members open it in Argus Eye. They need to have joined first (their keys on chain).</p>
          <button className="link" disabled={busy} onClick={make}>Make a new invite</button>
        </div>
      </div>
    </section>
  );
}
