import { useEffect, useRef, useState } from "react";
import {
  ChainSocket, DEFAULT_RPC_WS, RelayClient, reviewProposal, approveRound1, approveRound2, CRITICAL_PHRASE,
  type MemberKeys, type Review,
} from "@argus/core";
import { loadVault, saveVault, unlockVault, wipeVault } from "./vault.ts";
import { deriveMember, newMnemonic, isValidMnemonic } from "./keys.ts";
import { loadSettings, saveSettings, isDefaultNode, CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";
import { NewPayment } from "./NewPayment.tsx";
import { Join } from "./Join.tsx";
import { loadContacts, contactName } from "./contacts.ts";
import { JudgeMode } from "./JudgeMode.tsx";
import { loadDemo, clearDemo, demoPost, botNotes, FALLBACK, type DemoState } from "./demo.ts";
import { DemoHome } from "./DemoHome.tsx";
import { AutoFinish } from "./AutoFinish.tsx";
import { DEMO_TAMPERS, caughtBy } from "@argus/core";
import { Ocellus, EyeMark, useReveal, type Ring, type EyeState } from "./Ocellus.tsx";

type View = { name: "loading" } | { name: "setup" } | { name: "unlock" } | { name: "home" } | { name: "review"; id: string } | { name: "settings" } | { name: "pay" } | { name: "join" } | { name: "judge" };

/** The proposal id from a scanned link (…#/p/<64 hex>) or a pasted id. */
export function idFromText(t: string): string | null {
  const m = t.trim().match(/(?:#\/p\/)?([0-9a-f]{64})\s*$/i);
  return m ? m[1].toLowerCase() : null;
}

export function App() {
  const [view, setView] = useState<View>({ name: "loading" });
  const [me, setMe] = useState<MemberKeys | null>(null);
  const [saved, setSettings] = useState<Settings>(loadSettings());
  const [demo, setDemo] = useState<DemoState | null>(loadDemo());
  // Judge Mode: this browser proposes for its demo treasury. Saved settings are left alone.
  const settings: Settings = demo?.treasury ? { ...saved, treasury: demo.treasury, demo: { funder: demo.funder ?? "" } } : saved;
  const [pendingId, setPendingId] = useState<string | null>(idFromText(location.hash));

  useEffect(() => {
    const d = loadDemo();
    if (d?.treasury) deriveMember(d.mnemonic).then((k) => { setMe(k); setView({ name: "home" }); }, () => setView({ name: "setup" }));
    else loadVault().then((v) => setView(v ? { name: "unlock" } : { name: "setup" }), () => setView({ name: "setup" }));
    const onHash = () => setPendingId(idFromText(location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (me && pendingId) setView({ name: "review", id: pendingId });
  }, [me, pendingId]);

  const unlocked = (k: MemberKeys) => {
    setMe(k);
    setView(pendingId ? { name: "review", id: pendingId } : { name: "home" });
  };

  return (
    <main>
      <header>
        <EyeMark />
        <strong>Argus Eye</strong>
        <span className="where">testnet, {CHAIN_ID}</span>
      </header>
      {view.name === "loading" && <p>Loading…</p>}
      {view.name === "setup" && <Setup onDone={unlocked} onJudge={() => setView({ name: "judge" })} />}
      {view.name === "judge" && <JudgeMode settings={settings} onDone={(k, d) => { setDemo(d); unlocked(k); }} onBack={async () => setView((await loadVault().catch(() => undefined)) ? { name: "unlock" } : { name: "setup" })} />}
      {view.name === "unlock" && <Unlock onDone={unlocked} onReset={() => setView({ name: "setup" })} onJudge={() => setView({ name: "judge" })} />}
      {view.name === "home" && me && (
        <Home me={me} settings={settings} onOpen={(id) => { location.hash = `#/p/${id}`; setPendingId(id); }} onSettings={() => setView({ name: "settings" })} onPay={() => setView({ name: "pay" })} onJoin={() => setView({ name: "join" })}
          onLeaveDemo={async () => { if (!confirm("Leave Judge Mode? The test key is removed from this browser.")) return; clearDemo(); setDemo(null); setMe(null); history.replaceState(null, "", location.pathname); setPendingId(null); setView((await loadVault().catch(() => undefined)) ? { name: "unlock" } : { name: "setup" }); }} />
      )}
      {view.name === "join" && me && (
        <Join me={me} settings={settings} onBack={() => setView({ name: "home" })} />
      )}
      {view.name === "pay" && me && (
        <NewPayment me={me} settings={settings} onCreated={(id) => { location.hash = `#/p/${id}`; setPendingId(id); }} onBack={() => setView({ name: "home" })} />
      )}
      {view.name === "review" && me && (
        <ReviewView key={view.id} id={view.id} me={me} settings={settings} onClose={() => { history.replaceState(null, "", location.pathname); setPendingId(null); setView({ name: "home" }); }} />
      )}
      {view.name === "settings" && (
        <SettingsView settings={settings} onSave={(s) => { saveSettings(s); setSettings(s); setView({ name: "home" }); }} onBack={() => setView({ name: "home" })} />
      )}
    </main>
  );
}

// ---------- setup / unlock

function Setup({ onDone, onJudge }: { onDone: (k: MemberKeys) => void; onJudge: () => void }) {
  const [mode, setMode] = useState<"choose" | "new" | "import">("choose");
  const [phrase, setPhrase] = useState("");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const finish = async () => {
    setErr("");
    if (!isValidMnemonic(phrase)) return setErr("That recovery phrase is not valid.");
    if (pass !== pass2) return setErr("The passphrases do not match.");
    setBusy(true);
    try {
      const k = await deriveMember(phrase);
      await saveVault(phrase, k.address, pass);
      onDone(k);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (mode === "choose")
    return (
      <section>
        <Ocellus rings={["pass", "pass", "pass", "pass"]} state="quiet" size={150} />
        <h1>Set up this phone</h1>
        <p>This phone will hold your keys for one treasury. They never leave the phone.</p>
        <button onClick={() => { setPhrase(newMnemonic()); setMode("new"); }}>Create a new key</button>
        <button className="secondary" onClick={() => setMode("import")}>I have a recovery phrase</button>
        <h2>Just looking?</h2>
        <p>Try Argus in about a minute, with no friends needed. You get a test treasury with 2 bots as the other members.</p>
        <button className="secondary" onClick={onJudge}>Try it as a judge (demo)</button>
      </section>
    );
  return (
    <section>
      <h1>{mode === "new" ? "Your recovery phrase" : "Enter your recovery phrase"}</h1>
      {mode === "new" ? (
        <>
          <p>Write these 24 words on paper. Anyone with them can sign for you. Argus cannot recover them.</p>
          <ol className="words">{phrase.split(" ").map((w, i) => <li key={i}>{w}</li>)}</ol>
          <label className="row"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I wrote them down</label>
        </>
      ) : (
        <textarea rows={4} value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="24 words, separated by spaces" autoCapitalize="none" autoComplete="off" spellCheck={false} />
      )}
      <label>Passphrase for this phone (10+ characters)
        <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
      </label>
      <label>Type it again
        <input type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} autoComplete="new-password" />
      </label>
      {err && <p className="bad">{err}</p>}
      <button disabled={busy || (mode === "new" && !saved)} onClick={finish}>{busy ? "Encrypting…" : "Save on this phone"}</button>
      <button className="secondary" onClick={() => setMode("choose")}>Back</button>
    </section>
  );
}

function Unlock({ onDone, onReset, onJudge }: { onDone: (k: MemberKeys) => void; onReset: () => void; onJudge: () => void }) {
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setErr("");
    try {
      onDone(await deriveMember(await unlockVault(pass)));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <Ocellus rings={["pass", "pass", "pass", "pass"]} state="quiet" size={150} />
      <h1>Unlock</h1>
      <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="Passphrase" autoFocus />
      {err && <p className="bad">{err}</p>}
      <button disabled={busy} onClick={go}>{busy ? "Unlocking…" : "Unlock"}</button>
      <details>
        <summary>Forgot the passphrase?</summary>
        <p>Remove the key from this phone and set it up again from your recovery phrase.</p>
        <button className="danger" onClick={async () => { if (confirm("Remove the key from this phone? You need your recovery phrase to set it up again.")) { await wipeVault(); onReset(); } }}>Remove key from this phone</button>
      </details>
      <button className="link" onClick={onJudge}>Just looking? Try it as a judge (demo)</button>
    </section>
  );
}

// ---------- home

function Home({ me, settings, onOpen, onSettings, onPay, onJoin, onLeaveDemo }: { me: MemberKeys; settings: Settings; onOpen: (id: string) => void; onSettings: () => void; onPay: () => void; onJoin: () => void; onLeaveDemo: () => void }) {
  const [text, setText] = useState("");
  const [scanning, setScanning] = useState(false);
  const [err, setErr] = useState("");
  if (settings.demo) return <DemoHome me={me} settings={settings} onOpen={onOpen} onPay={onPay} onLeave={onLeaveDemo} />;
  const open = (t: string) => {
    const id = idFromText(t);
    if (!id) return setErr("That is not an Argus proposal link.");
    onOpen(id);
  };
  return (
    <section>
      <h1>Ready to sign</h1>
      <p className="muted">Your address</p>
      <p className="mono">{me.address}</p>
      <AutoFinish me={me} settings={settings} />
      <button onClick={() => setScanning(true)}>Scan a proposal QR</button>
      <button className="secondary" onClick={onPay}>New payment</button>
      <button className="secondary" onClick={onJoin}>Join a treasury</button>
      {scanning && <Scanner onResult={(t) => { setScanning(false); open(t); }} onCancel={() => setScanning(false)} />}
      <label>Or paste the proposal link
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="https://…#/p/…" autoCapitalize="none" />
      </label>
      <button className="secondary" onClick={() => open(text)}>Open</button>
      {err && <p className="bad">{err}</p>}
      <p className="muted small">Chain: {isDefaultNode(settings) ? "QoreChain public node" : settings.node}. Relay: {settings.relay}</p>
      <button className="link" onClick={onSettings}>Settings</button>
    </section>
  );
}

function Scanner({ onResult, onCancel }: { onResult: (t: string) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stream: MediaStream | undefined;
    let stop = false;
    (async () => {
      const BD = (window as any).BarcodeDetector;
      if (!BD) return setErr("This browser cannot scan codes. Paste the link instead.");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        video.current!.srcObject = stream;
        await video.current!.play();
        const det = new BD({ formats: ["qr_code"] });
        while (!stop) {
          const codes = await det.detect(video.current!).catch(() => []);
          if (codes.length) return onResult(codes[0].rawValue);
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch (e: any) {
        setErr("Camera not available: " + e.message);
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="scanner">
      <video ref={video} playsInline muted />
      {err && <p className="bad">{err}</p>}
      <button className="secondary" onClick={onCancel}>Cancel</button>
    </div>
  );
}

// ---------- review and sign

function ReviewView({ id, me, settings, onClose }: { id: string; me: MemberKeys; settings: Settings; onClose: () => void }) {
  const [review, setReview] = useState<Review | null>(null);
  const [err, setErr] = useState("");
  const [phrase, setPhrase] = useState("");
  const [stage, setStage] = useState<"review" | "signing" | "waiting" | "round2" | "done">("review");
  const [note, setNote] = useState("");
  const chainRef = useRef<ChainSocket | null>(null);
  const [sentHash, setSentHash] = useState("");
  const relay = new RelayClient(settings.relay);
  // How many check results are on screen. The checks have all finished by then; this only paces the telling.
  const shown = useReveal(4, review?.record.id ?? "", !!review);
  const [signers, setSigners] = useState<number[]>([]);
  useEffect(() => {
    if (stage !== "done" || !review) return;
    relay.get(review.record.id).then((rec) => setSigners(Object.keys(rec.pq).map(Number).sort((a, b) => a - b)), () => {});
  }, [stage]);

  useEffect(() => {
    let cancelled = false;
    const chain = new ChainSocket(settings.node);
    chainRef.current = chain;
    reviewProposal({ id, relay, chain, chainId: CHAIN_ID, me })
      .then((r) => {
        if (cancelled) return;
        setReview(r);
        // Go on to round 2 only if the fresh review passes. A refusal is shown, never signed past.
        if (r.alreadySignedRound1 && r.ok) setStage("waiting");
      })
      .catch((e) => !cancelled && setErr(e.message));
    return () => {
      cancelled = true;
      chain.close();
    };
  }, [id]);

  // after round 1: wait for the other members, then do round 2 (after checking the final body)
  useEffect(() => {
    if (stage !== "waiting" || !review) return;
    let stop = false;
    (async () => {
      while (!stop) {
        try {
          const r = await approveRound2(review, me, relay, chainRef.current ?? undefined);
          if (r.done && !r.hash && settings.demo) {
            const now = await relay.get(review.record.id);
            if (!now.txBytes) { setNote("Waiting for the bot's final signature…"); await new Promise((ok) => setTimeout(ok, 3000)); continue; }
            const b = now.broadcast ?? (await relay.broadcast(review.record.id));
            if (b.code !== 0) throw new Error(`The chain refused it: code ${b.code} ${b.rawLog ?? ""}`);
            r.hash = b.hash;
          }
          if (r.done || !review.inRound2Set) {
            setStage("done");
            if (r.hash) setSentHash(r.hash);
            setNote(r.hash ? (settings.demo ? "Sent. 2 of 3 post-quantum signatures: yours and a bot's." : "All signatures are in. This phone sent the transaction to the chain.") : r.done ? "Your final signature is in." : "Your post-quantum signature is in. You are not in the round-2 set, so you are done.");
            return;
          }
          setNote(r.why ?? "");
        } catch (e: any) {
          setErr(e.message);
          return;
        }
        await new Promise((r) => setTimeout(r, 4000));
      }
    })();
    return () => { stop = true; };
  }, [stage, review]);

  const sign = async () => {
    if (!review) return;
    setErr("");
    setStage("signing");
    try {
      await approveRound1(review, me, relay, phrase);
      if (settings.demo) {
        setStage("waiting");
        const co = await demoPost(settings.relay, `/demo/cosign/${review.record.id}`);
        botNotes.set(review.record.id, { signed: co.signed, reasons: co.reasons });
        if (!co.signed) throw new Error("The bot refused: " + co.reasons.join(" "));
        return;
      }
      setStage("waiting");
    } catch (e: any) {
      setErr(e.message);
      setStage("review");
    }
  };

  if (err && !review) return <section><h1>Cannot open this proposal</h1><p className="bad">{err}</p>{settings.demo && <p>{FALLBACK}</p>}<button className="secondary" onClick={onClose}>Back</button></section>;
  if (!review) return <section><h1 className="verdict">Checking</h1><Ocellus rings={["idle", "idle", "idle", "idle"]} state="scanning" /><p className="tally">This phone is fetching the proposal and checking it with QoreChain…</p></section>;
  const r = review;
  const contacts = loadContacts();
  const memberName = (slot: number) => {
    const a = r.memberSet.members[slot];
    if (settings.demo && slot !== r.slot) return `Bot (member ${slot + 1}, demo stand-in)`;
    const n = a ? contactName(contacts, a) : undefined;
    return slot === r.slot ? "You" : n ? `${n} (member ${slot + 1})` : `Member ${slot + 1}`;
  };
  const link = `${location.origin}${location.pathname}#/p/${r.record.id}`;
  const share = async () => {
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: "Argus proposal", text: r.intent?.sentence ?? "Argus proposal", url: link });
      else { await navigator.clipboard.writeText(link); setNote("Link copied. Send it to the other signer."); }
    } catch { /* cancelled */ }
  };
  const checks = eyeChecks(r, memberName);
  const rings = checks.map((c) => c.ring);
  const attackDemo = settings.demo && botNotes.get(r.record.id)?.attack;
  const canSign = stage === "review" && r.ok && !attackDemo;
  const phraseOk = !r.critical || phrase.trim() === CRITICAL_PHRASE;
  const eyeState: EyeState = stage === "signing" || stage === "done" ? "quiet" : r.ok ? "ready" : r.waitingForProposer ? "waiting" : "refused";
  const failed = checks.filter((c) => c.ring === "fail").length;
  const allShown = shown >= checks.length;
  const hash = sentHash || r.record.broadcast?.hash || "";
  return (
    <section>
      <h1 className={`verdict ${r.ok ? "" : r.waitingForProposer ? "hold" : "stop"}`}>
        {stage === "done" ? (hash ? "Sent" : "Your part is done") : r.ok ? (r.iAmProposer && !r.alreadySignedRound1 ? "Is this what you meant?" : "Check, then sign") : r.waitingForProposer ? "Not ready yet" : "Do not sign"}
      </h1>
      {r.sealed && <p className="good small" style={{ textAlign: "center" }}>Sealed. Only this treasury's members can read it. The relay stores scrambled data.</p>}

      {stage !== "done" && (
        <div className="sentence" aria-live="polite">
          <p className="claim">{withAddresses(r.intent?.sentence ?? r.english.join(". "))}</p>
          <p className="who">
            {r.intent ? (r.iAmProposer ? "Your intent, made from the transaction." : `${memberName(r.intent.proposer)} wrote and signed this.`) : "Nobody signed what this does."}
            {r.intent?.label && <> To, in their words: {r.intent.label}.</>}
            {r.intent?.reason && <> Why: {r.intent.reason}.</>}
          </p>
          <ul className="checks">
            {checks.map((c, i) => (
              <li key={c.tag} className={`${c.ring} ${i < shown ? "on" : ""}`}>
                <span className="mark" aria-hidden="true">{i >= shown ? " " : c.ring === "pass" ? "✓" : c.ring === "fail" ? "✗" : c.ring === "wait" ? "…" : "○"}</span>
                <span>{i < shown ? withAddresses(c.text) : " "}</span>
                <span className="tag">{c.tag}</span>
              </li>
            ))}
          </ul>
          <p className={`tally ${allShown && r.ok ? "all" : ""}`}>
            {!allShown ? "Reading the results from this phone…" : failed ? `${failed} of ${checks.length} checks failed, on this phone.` : r.waitingForProposer ? "Waiting for the proposer to confirm on their phone." : `Every check passed, on this phone. Nothing came from the relay on trust.`}
          </p>
        </div>
      )}

      {r.flags.length > 0 && stage !== "done" && (
        <div className={`box ${r.critical ? "bad" : "warn"}`}>
          {r.flags.map((f, i) => <p key={i}><strong>{f.level === "CRITICAL" ? "Danger" : f.level === "HIGH" ? "Look closely" : "Note"}: {f.title}.</strong> {f.why}</p>)}
        </div>
      )}
      {canSign && r.critical && (
        <label>To sign anyway, type <strong>{CRITICAL_PHRASE}</strong>
          <input value={phrase} onChange={(e) => setPhrase(e.target.value)} autoCapitalize="none" autoComplete="off" />
        </label>
      )}
      {stage !== "done" && (
        <Ocellus
          rings={rings}
          state={eyeState}
          shown={shown}
          onHeld={canSign && phraseOk && allShown ? sign : undefined}
          holdLabel={r.iAmProposer ? "Hold the eye: yes, this is what I meant" : "Hold the eye to sign with your post-quantum key"}
        />
      )}
      {!r.ok && allShown && !r.waitingForProposer && (
        <div className="stop-box" role="alert">
          <h3>Your phone caught it</h3>
          <p>{plainStop(r)}</p>
          <p>Nothing was signed. The money stays put.</p>
          <details><summary>Exactly what the phone found</summary>{r.refusals.map((x, i) => <p key={i} className="small">{x}</p>)}</details>
        </div>
      )}
      {r.waitingForProposer && <div className="box warn">{r.refusals.map((x, i) => <p key={i}>{x}</p>)}</div>}

      {attackDemo && (() => {
        const a = botNotes.get(r.record.id)!.attack!;
        const t = DEMO_TAMPERS.find((x) => x.id === a.change)!;
        const caught = caughtBy(r);
        return (
          <>
            <div className="box warn">
              <p><strong>What you did as the hacker:</strong> {a.change === "none" ? "you changed nothing." : `"${t.label}".`} Bot (member {a.proposer + 1}, demo stand-in) proposed "Pay 0.05 QOR to the Argus demo funder" and signed those bytes. The relay then served {a.change === "none" ? "them unchanged" : "your changed version, with the bot's signature still attached"}. This phone fetched it fresh from the relay and checked it.</p>
              <p className="small">Expected: {t.expect}</p>
            </div>
            {r.ok
              ? <p className="good">Every check passes, which is right: nothing was changed. (No need to sign: this is the bot's proposal, not yours.)</p>
              : <p className="good"><strong>Caught by: {caught.join(", ") || "the checks above"}.</strong> Your phone refused without trusting the relay.</p>}
            <div className={`box ${a.checksPassed ? "" : "bad"}`}>
              <p><strong>The other bot (member {a.otherBot + 1}, demo stand-in) ran the same checks: {a.checksPassed ? "passed" : "refused"}.</strong></p>
              {a.checkRefusals.map((x, i) => <p key={i} className="small">{x}</p>)}
              <p className="small">It does not sign either way: bots only sign what the human member proposed.</p>
            </div>
          </>
        );
      })()}

      {canSign && !phraseOk && <p className="tally">Type the phrase above, then hold the eye.</p>}
      {stage === "signing" && <p className="tally">Signing with ML-DSA-87, on this phone…</p>}
      {stage === "waiting" && (
        <>
          <p className="tally all">Signed. {note || "Waiting for the others."}</p>
          {!settings.demo && <button className="secondary" onClick={share}>Send the link to the other signer</button>}
          {!settings.demo && <p className="muted small mono">{link}</p>}
        </>
      )}
      {stage === "done" && (
        hash ? (
          <div className="receipt" aria-label="Receipt">
            <div className="paid"><span className="seal"><EyeMark size={38} /></span><h3>On chain</h3></div>
            <p className="what">{withAddresses(r.intent?.sentence ?? r.english.join(". "))}</p>
            <dl>
              <dt>Signed</dt><dd>{r.memberSet.threshold} of {r.memberSet.publicKeys.length} members</dd>
              <dt>By</dt><dd>{signers.length ? signers.map((s) => memberName(s)).join(", ") : "the members"} <span className="tick">✓</span></dd>
              <dt>Signatures</dt><dd>post-quantum, ML-DSA-87</dd>
              <dt>Fee</dt><dd>{r.fee}</dd>
              <dt>Chain</dt><dd>{CHAIN_ID} (testnet)</dd>
              <dt>Transaction</dt><dd><a className="mono" href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…{hash.slice(-6)}</a></dd>
            </dl>
            <p className="small" style={{ marginTop: 14 }}>{note}</p>
          </div>
        ) : <p className="tally all">{note}</p>
      )}
      {settings.demo && botNotes.get(r.record.id) && !attackDemo && (() => {
        const n = botNotes.get(r.record.id)!;
        return (
          <div className={`box ${n.signed ? "" : "bad"}`}>
            <p><strong>{n.signed ? "A bot (demo stand-in) checked it and signed." : "The bot refused."}</strong></p>
            {n.reasons.map((x, i) => <p key={i} className="small">{x}</p>)}
          </div>
        );
      })()}
      {err && <p className="bad">{err}</p>}

      <h2>The details</h2>
      <ul className="facts">{r.english.map((e, i) => <li key={i}>{withAddresses(e)}</li>)}</ul>
      {r.summary.memo && <p className="muted small">Memo: {r.summary.memo}</p>}
      <p className="muted small">Fee: {r.fee}</p>
      <details><summary>What the chain shows ({r.chainLines.filter((s) => !s.expert).length} lines)</summary>
        <pre className="chainlines">{r.chainLines.filter((s) => !s.expert).map((s) => `${"  ".repeat(s.indent)}${s.title}${s.title ? ": " : ""}${s.content}`).join("\n")}</pre>
      </details>
      <details>
        <summary>Extra check: read these words to the other signers</summary>
        <p className="fingerprint">{r.fingerprint.words.join(" ")}</p>
        <p className="muted mono small">{r.fingerprint.shortHex}</p>
        <p className="muted small">Your phone already checks the intent and every signature itself. These words are a second check you can do by voice.</p>
      </details>
      <p className="muted small">Treasury <span className="mono">{r.proposal.treasury}</span>, transaction #{r.proposal.sequence}. {r.slot >= 0 ? `You are member ${r.slot + 1} of ${r.memberSet.publicKeys.length}. ` : ""}{r.memberSet.threshold} of {r.memberSet.publicKeys.length} must sign. Post-quantum signatures so far: {Object.keys(r.record.pq).length}.</p>
      <button className="secondary" onClick={onClose}>Close</button>
    </section>
  );
}

/** The four checks, in the order of the rings (outside in). Built only from the finished review. */
function eyeChecks(r: Review, name: (slot: number) => string): { ring: Ring; text: string; tag: string }[] {
  const intentProblem = (x: string) => /signed intent says|intent claims|match it to an intent|No signed intent/i.test(x);
  const crossProblem = (x: string) => /signature does not match these bytes/.test(x);
  const chainProblem = (x: string) => /chain reads this transaction differently/.test(x);
  const waitProblem = (x: string) => /has not confirmed it on their phone yet/.test(x);
  const other = r.refusals.filter((x) => !intentProblem(x) && !crossProblem(x) && !chainProblem(x) && !waitProblem(x));
  const intentBad = r.refusals.find(intentProblem);
  const actual = intentBad?.match(/the transaction does this: "(.*)"\.$/)?.[1];
  const bad = r.crossCheck.filter((c) => !c.ok);
  const good = r.crossCheck.filter((c) => c.ok);
  return [
    other.length
      ? { ring: "fail", text: "but it is not the proposal you opened, or not for your treasury", tag: "proposal id" }
      : { ring: "pass", text: "it is the proposal you opened, for your treasury", tag: "proposal id" },
    !r.intent
      ? { ring: "fail", text: "but nobody signed what it does", tag: "Intent Lock" }
      : intentBad
        ? { ring: "fail", text: actual ? `but the bytes do this: ${actual}` : "but the bytes do something else", tag: "Intent Lock" }
        : { ring: "pass", text: "the bytes do exactly that", tag: "Intent Lock" },
    bad.length
      ? { ring: "fail", text: `but ${bad.map((c) => name(c.slot)).join(" and ")}'s signature is not on these bytes`, tag: "Cross-Check" }
      : r.waitingForProposer
        ? { ring: "wait", text: "the proposer has not signed it yet", tag: "Cross-Check" }
        : good.length
          ? { ring: "pass", text: `${good.map((c) => name(c.slot)).join(" and ")} signed these exact bytes`, tag: "Cross-Check" }
          : { ring: "idle", text: "nobody has signed yet. You would be first", tag: "Cross-Check" },
    r.chainAgrees
      ? { ring: "pass", text: "QoreChain reads them the same way", tag: "chain check" }
      : { ring: "fail", text: "but QoreChain reads them differently", tag: "chain check" },
  ];
}

/** One plain line for the stop box. */
function plainStop(r: Review): string {
  const c = caughtBy(r);
  if (c.includes("Intent Lock") || c.includes("Cross-Check")) return "Someone changed this after it was written and signed.";
  if (c.includes("Chain check")) return "The chain would read these bytes differently from what you see here.";
  if (c.includes("Proposal id")) return "This is not the proposal in the link or code you opened.";
  return "A check failed. Read what the phone found below.";
}

/** Addresses inside a sentence, shown in full, in monospace, so they can be read character by character. */
function withAddresses(s: string) {
  return s.split(/(qor1[0-9a-z]{38,}|0x[0-9a-fA-F]{40})/).map((part, i) => (i % 2 ? <span key={i} className="addr">{part}</span> : part));
}

// ---------- settings

function SettingsView({ settings, onSave, onBack }: { settings: Settings; onSave: (s: Settings) => void; onBack: () => void }) {
  const [s, setS] = useState(settings);
  const [nodeCheck, setNodeCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const testNode = async (url: string) => {
    setNodeCheck({ ok: true, text: "Checking…" });
    if (!/^wss?:\/\//.test(url)) return setNodeCheck({ ok: false, text: "The address must start with wss:// (or ws:// on your own network)." });
    const c = new ChainSocket(url, 10000);
    try {
      const st = await c.call("status", {});
      const net = st?.node_info?.network;
      const h = st?.sync_info?.latest_block_height;
      if (net !== CHAIN_ID) return setNodeCheck({ ok: false, text: `This node is on "${net ?? "unknown"}", not ${CHAIN_ID}. Argus will not use it.` });
      if (st?.sync_info?.catching_up) return setNodeCheck({ ok: false, text: `This node is still catching up (block ${h}). Try again later.` });
      setNodeCheck({ ok: true, text: `Works. ${CHAIN_ID}, block ${h}.` });
    } catch (e: any) {
      setNodeCheck({ ok: false, text: `Could not reach this node: ${e?.message || "no answer"}. Check the address. It must accept connections from a browser.` });
    } finally {
      c.close();
    }
  };
  return (
    <section>
      <h1>Settings</h1>
      <label>Relay (where proposals and signatures wait)
        <input value={s.relay} onChange={(e) => setS({ ...s, relay: e.target.value })} autoCapitalize="none" />
      </label>
      <label>Treasury you propose payments for
        <input value={s.treasury} onChange={(e) => setS({ ...s, treasury: e.target.value.trim() })} autoCapitalize="none" />
      </label>
      <label>QoreChain node (RPC WebSocket)
        <input value={s.node} onChange={(e) => { setS({ ...s, node: e.target.value.trim() }); setNodeCheck(null); }} autoCapitalize="none" />
      </label>
      <button className="secondary" onClick={() => testNode(s.node)}>Test this node</button>
      {!isDefaultNode(s) && <button className="secondary" onClick={() => { setS({ ...s, node: DEFAULT_RPC_WS }); setNodeCheck(null); }}>Use the default node</button>}
      {nodeCheck && <p className={nodeCheck.ok ? "good" : "bad"}>{nodeCheck.text}</p>}
      <p className="muted small">The phone checks every proposal with this node directly. Use your own node if you run one. It must be a CometBFT RPC WebSocket, for example wss://your-node/websocket.</p>
      <button onClick={() => onSave(s)}>Save</button>
      <button className="secondary" onClick={onBack}>Back</button>
    </section>
  );
}
