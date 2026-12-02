import { useEffect, useRef, useState } from "react";
import {
  ChainSocket, DEFAULT_RPC_WS, RelayClient, reviewProposal, approveRound1, approveRound2, CRITICAL_PHRASE,
  raiseAlarm, checkedAlarms, type MemberKeys, type Review, type Alarm,
} from "@argus/core";
import { loadVault, saveVault, unlockVault, wipeVault } from "./vault.ts";
import { deriveMember, newMnemonic, isValidMnemonic } from "./keys.ts";
import { loadSettings, saveSettings, isDefaultNode, CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";
import { NewPayment } from "./NewPayment.tsx";
import { Join } from "./Join.tsx";
import { loadContacts, contactName } from "./contacts.ts";
import { JudgeMode } from "./JudgeMode.tsx";
import { loadDemo, clearDemo, demoPost, botNotes, FALLBACK, DASHBOARD_URL, type DemoState } from "./demo.ts";
import { DemoHome } from "./DemoHome.tsx";
import { AutoFinish } from "./AutoFinish.tsx";
import { DEMO_TAMPERS, caughtBy, intentSentence } from "@argus/core";
import { useReveal, parsePay, withAddresses, Payment, CrackedPane, HoldButton, Signers } from "./Glass.tsx";
import { Logo } from "./Logo.tsx";
import { RoomView, SetupSign } from "./NewTreasury.tsx";
import { isSetup } from "@argus/core";

type View = { name: "loading" } | { name: "setup" } | { name: "unlock" } | { name: "home" } | { name: "review"; id: string } | { name: "settings" } | { name: "pay" } | { name: "join" } | { name: "judge" } | { name: "room"; id: string };

/** The proposal id from a scanned link (…#/p/<64 hex>) or a pasted id. */
export function idFromText(t: string): string | null {
  const m = t.trim().match(/(?:#\/p\/)?([0-9a-f]{64})\s*$/i);
  return m ? m[1].toLowerCase() : null;
}

/** The invite id from a link (…#/room/<32 hex>). */
export function roomFromText(t: string): string | null {
  const m = t.trim().match(/#\/room\/([0-9a-f]{32})\s*$/i);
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
  const [pendingRoom, setPendingRoom] = useState<string | null>(roomFromText(location.hash));

  useEffect(() => {
    const d = loadDemo();
    if (d?.treasury) deriveMember(d.mnemonic).then((k) => { setMe(k); setView({ name: "home" }); }, () => setView({ name: "setup" }));
    else loadVault().then((v) => setView(v ? { name: "unlock" } : { name: "setup" }), () => setView({ name: "setup" }));
    const onHash = () => { setPendingId(idFromText(location.hash)); setPendingRoom(roomFromText(location.hash)); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (me && pendingId) setView({ name: "review", id: pendingId });
    else if (me && pendingRoom && !demo) setView({ name: "room", id: pendingRoom });
  }, [me, pendingId, pendingRoom]);

  const unlocked = (k: MemberKeys) => {
    setMe(k);
    setView(pendingId ? { name: "review", id: pendingId } : pendingRoom && !loadDemo()?.treasury ? { name: "room", id: pendingRoom } : { name: "home" });
  };
  const goHome = () => { history.replaceState(null, "", location.pathname); setPendingId(null); setPendingRoom(null); setView({ name: "home" }); };
  const switchTreasury = (t: string) => { const s = { ...saved, treasury: t }; saveSettings(s); setSettings(s); };

  return (
    <main>
      <div className="glow" aria-hidden="true" />
      <header>
        <strong className="brand"><Logo size={22} /><span>Argus</span></strong>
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
        <ReviewOrSetup key={view.id} id={view.id} me={me} settings={settings} onUseTreasury={switchTreasury} onClose={goHome} />
      )}
      {view.name === "room" && me && (
        <RoomView key={view.id} roomId={view.id} me={me} settings={settings} onUseTreasury={switchTreasury} onJoin={() => setView({ name: "join" })} onBack={goHome} />
      )}
      {view.name === "settings" && (
        <SettingsView settings={settings} onSave={(s) => { saveSettings(s); setSettings(s); setView({ name: "home" }); }} onBack={() => setView({ name: "home" })} />
      )}
    </main>
  );
}

/** A link to a treasury setup opens the setup screen; anything else is a payment review. */
function ReviewOrSetup({ id, me, settings, onUseTreasury, onClose }: { id: string; me: MemberKeys; settings: Settings; onUseTreasury: (t: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<"?" | "setup" | "payment">("?");
  useEffect(() => {
    new RelayClient(settings.relay).get(id).then((r) => setKind(isSetup(r.proposal) ? "setup" : "payment"), () => setKind("payment"));
  }, [id]);
  if (kind === "?") return <section><p>Opening…</p></section>;
  if (kind === "payment") return <ReviewView id={id} me={me} settings={settings} onClose={onClose} />;
  return (
    <section>
      <h1>New treasury</h1>
      <SetupSign id={id} me={me} settings={settings} onUseTreasury={onUseTreasury} />
      <button className="secondary" onClick={onClose}>Back</button>
    </section>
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
        <h1 className="big">Set up this phone</h1>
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
      <h1 className="big">Unlock</h1>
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
    if (roomFromText(t)) { location.hash = `#/room/${roomFromText(t)}`; return; }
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

/** Other members' phones refused this payment as changed. Each alarm was checked on this phone against that member's key on chain. */
function AlarmBanner({ alarms, name }: { alarms: Alarm[]; name: (slot: number) => string }) {
  return (
    <div className="box bad alarm" role="alert">
      <p><strong>Alarm: {alarms.map((a) => name(a.slot)).join(" and ")} {alarms.length > 1 ? "say" : "says"} this payment was changed.</strong></p>
      {alarms.map((a) => <p key={a.slot} className="small">{name(a.slot)}'s phone refused it: {a.reasons[0]}</p>)}
      <p className="small">Checked on this phone: signed with their ML-DSA-87 key on chain. Your own checks below still decide.</p>
    </div>
  );
}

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
  // Team Tamper Alarm: when this phone refuses a changed payment, it tells the other members (signed, ML-DSA-87).
  const [alarm, setAlarm] = useState<{ state: "sending" | "sent" | "failed"; checked?: boolean; msg?: string } | null>(null);
  useEffect(() => {
    if (!review || review.ok || review.waitingForProposer) return;
    let off = false;
    setAlarm({ state: "sending" });
    raiseAlarm(review, me, relay, CHAIN_ID)
      .then(async (a) => {
        if (off) return;
        if (!a) return setAlarm(null);
        // Read it back from the relay and check the signature here, as the other members' phones will.
        const rec = await relay.get(review.record.id).catch(() => null);
        const checked = !!rec && checkedAlarms(rec, review.memberSet.publicKeys, review.proposal.treasury).some((x) => x.slot === review.slot);
        if (!off) setAlarm({ state: "sent", checked });
      })
      .catch((e) => !off && setAlarm({ state: "failed", msg: e.message }));
    return () => { off = true; };
  }, [review]);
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

  if (err && !review) return <section><h1>Can't open this payment</h1><p className="bad">{err}</p>{settings.demo && <p>{FALLBACK}</p>}<button className="secondary" onClick={onClose}>Back</button></section>;
  if (!review) return <section><h1 className="verdict">Checking</h1><div className="pane checking"><p className="lead">One moment</p><p className="claim">This phone is fetching the payment and checking it with QoreChain.</p></div></section>;
  const r = review;
  const contacts = loadContacts();
  const memberName = (slot: number) => {
    const a = r.memberSet.members[slot];
    if (settings.demo && slot !== r.slot) return `Bot (member ${slot + 1}, demo stand-in)`;
    const n = a ? contactName(contacts, a) : undefined;
    return slot === r.slot ? "You" : n ? `${n} (member ${slot + 1})` : `Member ${slot + 1}`;
  };
  /** A short name for the big lines: "You", "Bot 2" (demo), a contact's name, or "Member 2". */
  const shortName = (slot: number) => {
    const a = r.memberSet.members[slot];
    return slot === r.slot ? "You" : settings.demo ? `Bot ${slot + 1}` : (a && contactName(contacts, a)) || `Member ${slot + 1}`;
  };
  /** A name for an address this phone knows. Never the proposer's own label: that could name an attacker's address. */
  const knownName = (addr: string) =>
    settings.demo?.funder && addr === settings.demo.funder ? "the Argus demo funder" : addr === r.proposal.treasury ? "this treasury" : contactName(contacts, addr);
  const link = `${location.origin}${location.pathname}#/p/${r.record.id}`;
  const share = async () => {
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: "Argus proposal", text: r.intent?.sentence ?? "Argus proposal", url: link });
      else { await navigator.clipboard.writeText(link); setNote("Link copied. Send it to the other signer."); }
    } catch { /* cancelled */ }
  };
  const checks = eyeChecks(r, shortName);
  const attackDemo = settings.demo && botNotes.get(r.record.id)?.attack;
  const canSign = stage === "review" && r.ok && !attackDemo;
  const phraseOk = !r.critical || phrase.trim() === CRITICAL_PHRASE;
  const failed = checks.filter((c) => c.ring === "fail").length;
  const allShown = shown >= checks.length;
  const refused = !r.ok && !r.waitingForProposer;
  const hash = sentHash || r.record.broadcast?.hash || "";
  // What the bytes really do, made again on this phone from the decoded messages.
  const actual = intentSentence(r.summary.messages, r.proposal.treasury) ?? r.english.join(". ");
  const writer = r.intent ? shortName(r.intent.proposer) : "";
  // If the writer's signature is not on these bytes, the phone cannot say they wrote the note: only that it claims so.
  const writerSigBad = !!r.intent && r.crossCheck.some((c) => c.slot === r.intent!.proposer && !c.ok);
  const badSigners = r.crossCheck.filter((c) => !c.ok).map((c) => shortName(c.slot)).join(" and ");
  const lead = (who: string, s: string) => `${who} ${who === "You" ? "want" : "wants"} to ${parsePay(s) ? "send" : "do this:"}`;
  const written = r.intent?.sentence ?? actual;
  // The proposer's own words for the recipient, shown as their words, only when the bytes match what they wrote.
  const withLabel = (addr: string) => knownName(addr) ?? (r.ok && r.intent?.label ? `"${r.intent.label}", in ${writer === "You" ? "your" : `${writer}'s`} words` : undefined);
  // Only signatures this phone verified over these bytes count as "in".
  const signedSlots = stage === "done" && signers.length ? signers : r.crossCheck.filter((c) => c.ok).map((c) => c.slot);
  return (
    <section className="review">
      <div className="topline">
        <h1 className={`verdict ${refused ? "stop" : r.waitingForProposer ? "hold" : ""}`}>
          {stage === "done" ? (hash ? "Sent" : "Your part is done") : r.ok ? (r.iAmProposer && !r.alreadySignedRound1 ? "Is this what you meant?" : "Check, then approve") : r.waitingForProposer ? "Not ready yet" : "Do not approve"}
        </h1>
        <Signers total={r.memberSet.publicKeys.length} signed={signedSlots} me={r.slot} threshold={r.memberSet.threshold} />
      </div>
      {r.alarms.length > 0 && <AlarmBanner alarms={r.alarms} name={shortName} />}
      {refused && allShown && stage !== "done" && <p className="because">{plainStop(r)} Your phone caught it.</p>}
      {r.sealed && <p className="good small">Sealed. Only this treasury's members can read it. The relay stores scrambled data.</p>}

      {stage !== "done" && (refused && allShown ? (
        <CrackedPane
          top={r.intent ? <Payment lead={writerSigBad ? `It says ${writer} wrote` : `${writer} wrote`} sentence={r.intent.sentence} nameOf={knownName} /> : <><p className="lead">Nobody wrote down</p><p className="claim">what this payment does.</p></>}
          bottom={r.intent && actual !== r.intent.sentence
            ? <Payment lead={parsePay(actual) ? "But it really sends" : "But it really does this:"} sentence={actual} nameOf={knownName} tone="bad" />
            : !r.intent
              ? <Payment lead={parsePay(actual) ? "But it would send" : "But it would do this:"} sentence={actual} nameOf={knownName} tone="bad" />
              : <><p className="lead">But</p><p className="claim bad">{badSigners ? `${badSigners}'s signature isn't on it. It was changed after signing.` : plainStop(r)}</p></>}
        />
      ) : (
        // The amount is dim until every check has passed and is on screen, then it lights up.
        <div className={`pane ${r.waitingForProposer ? "waiting" : ""} ${allShown && r.ok ? "lit" : ""}`} aria-live="polite">
          <Payment lead={r.intent ? lead(writer, written) : "This payment would"} sentence={written} nameOf={withLabel} />
          {r.intent?.reason && <p className="reason">Why: {r.intent.reason}</p>}
        </div>
      ))}

      {stage !== "done" && (
        <>
          <ul className="checks">
            {checks.map((c, i) => (
              <li key={c.tag} className={`${c.ring} ${i < shown ? "on" : ""}`}>
                <span className="mark" aria-hidden="true">{i >= shown ? "" : c.ring === "pass" ? "✓" : c.ring === "fail" ? "✕" : c.ring === "wait" ? "…" : "○"}</span>
                <span className="text">{i < shown ? withAddresses(c.text) : " "}</span>
                <span className="tag">{c.tag}</span>
              </li>
            ))}
          </ul>
          <p className={`tally ${allShown && r.ok ? "all" : ""}`}>
            {!allShown ? "Reading the results…" : failed ? `${failed} of ${checks.length} checks failed, on this phone.` : r.waitingForProposer ? "Waiting for the proposer to confirm on their phone." : "Every check ran on this phone. Nothing was taken on trust."}
          </p>
        </>
      )}

      {r.flags.length > 0 && stage !== "done" && (
        <div className={`box ${r.critical ? "bad" : "warn"}`}>
          {r.flags.map((f, i) => <p key={i}><strong>{f.level === "CRITICAL" ? "Danger" : f.level === "HIGH" ? "Look closely" : "Note"}: {f.title}.</strong> {f.why}</p>)}
        </div>
      )}
      {canSign && r.critical && (
        <label>To approve anyway, type <strong>{CRITICAL_PHRASE}</strong>
          <input value={phrase} onChange={(e) => setPhrase(e.target.value)} autoCapitalize="none" autoComplete="off" />
        </label>
      )}
      {canSign && (
        <HoldButton
          onHeld={sign}
          disabled={!phraseOk || !allShown}
          label={!phraseOk ? "Type the phrase first" : r.iAmProposer ? "Hold: yes, I meant this" : "Hold to approve"}
        />
      )}
      {refused && allShown && stage !== "done" && (
        <>
          <p className="caught">Nothing was signed. The money stays put.</p>
          {alarm && (
            <div className={`box ${alarm.state === "failed" ? "warn" : "bad"} alarm-sent`} role="status">
              {alarm.state === "sending" && <p>Warning the other members…</p>}
              {alarm.state === "sent" && <>
                <p><strong>Your phone warned the other members.</strong> It signed an alarm with your ML-DSA-87 key. The relay took it only after checking that key on chain.</p>
                <p className="small">{alarm.checked ? "Read back and checked on this phone: the alarm is there and the signature is yours." : "Sent. This phone could not read it back yet."} {settings.demo ? "The dashboard now shows a red banner on this payment:" : "Their phones and the dashboard now show a red banner on this payment."}</p>
                {settings.demo && <p className="small"><a href={`${DASHBOARD_URL}/#/p/${r.record.id}`} target="_blank" rel="noreferrer">See the alarm on the dashboard</a></p>}
              </>}
              {alarm.state === "failed" && <p>Could not send the alarm: {alarm.msg} Tell the other members yourself. Your phone still signed nothing.</p>}
            </div>
          )}
          <details><summary>Exactly what the phone found</summary>{r.refusals.map((x, i) => <p key={i} className="small">{x}</p>)}</details>
        </>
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
              ? <p className="good">Every check passes, which is right: nothing was changed. (No need to approve: this is the bot's proposal, not yours.)</p>
              : <p className="good"><strong>Caught by: {caught.join(", ") || "the checks above"}.</strong> Your phone refused without trusting the relay.</p>}
            <div className={`box ${a.checksPassed ? "" : "bad"}`}>
              <p><strong>The other bot (member {a.otherBot + 1}, demo stand-in) ran the same checks: {a.checksPassed ? "passed" : "refused"}.</strong></p>
              {a.checkRefusals.map((x, i) => <p key={i} className="small">{x}</p>)}
              <p className="small">It does not sign either way: bots only sign what the human member proposed.</p>
            </div>
          </>
        );
      })()}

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
          <div className="pane receipt lit" aria-label="Receipt">
            <Payment lead="On chain" sentence={written} nameOf={withLabel} />
            <dl>
              <dt>Signed</dt><dd>{r.memberSet.threshold} of {r.memberSet.publicKeys.length} members</dd>
              <dt>By</dt><dd>{signers.length ? signers.map((s) => memberName(s)).join(", ") : "the members"} <span className="tick">✓</span></dd>
              <dt>Signatures</dt><dd>post-quantum, ML-DSA-87</dd>
              <dt>Fee</dt><dd>{r.fee}</dd>
              <dt>Chain</dt><dd>{CHAIN_ID} (testnet)</dd>
              <dt>Transaction</dt><dd><a className="mono" href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">{hash.slice(0, 10)}…{hash.slice(-6)}</a></dd>
            </dl>
            <p className="small muted">{note}</p>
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

type Ring = "idle" | "pass" | "fail" | "wait";

/** The four checks, in order. Built only from the finished review. */
function eyeChecks(r: Review, name: (slot: number) => string): { ring: Ring; text: string; tag: string }[] {
  const intentProblem = (x: string) => /signed intent says|intent claims|match it to an intent|No signed intent/i.test(x);
  const crossProblem = (x: string) => /signature does not match these bytes/.test(x);
  const chainProblem = (x: string) => /chain reads this transaction differently/.test(x);
  const waitProblem = (x: string) => /has not confirmed it on their phone yet/.test(x);
  const sharedProblem = (x: string) => /have the same post-quantum key/.test(x);
  const other = r.refusals.filter((x) => !intentProblem(x) && !crossProblem(x) && !chainProblem(x) && !waitProblem(x) && !sharedProblem(x));
  const shared = r.refusals.find(sharedProblem)?.match(/Members (\d+) and (\d+)/);
  const intentBad = r.refusals.find(intentProblem);
  const bad = r.crossCheck.filter((c) => !c.ok);
  const good = r.crossCheck.filter((c) => c.ok);
  const names = (cs: { slot: number }[]) => cs.map((c) => name(c.slot)).join(" and ");
  const writer = r.intent ? name(r.intent.proposer) : "";
  return [
    other.length
      ? { ring: "fail", text: "This isn't the payment you opened", tag: "Proposal id" }
      : { ring: "pass", text: "It's the payment you opened", tag: "Proposal id" },
    !r.intent
      ? { ring: "fail", text: "Nobody wrote down what it does", tag: "Intent Lock" }
      : intentBad
        ? { ring: "fail", text: `It doesn't do what ${writer === "You" ? "you" : writer} wrote`, tag: "Intent Lock" }
        : bad.some((c) => c.slot === r.intent!.proposer)
          ? { ring: "pass", text: "The written note matches what it does", tag: "Intent Lock" }
          : { ring: "pass", text: `${writer} wrote exactly this`, tag: "Intent Lock" },
    bad.length
      ? { ring: "fail", text: `${names(bad)}'s signature isn't on it. Someone changed it`, tag: "Cross-Check" }
      : shared
        ? { ring: "fail", text: `${name(Number(shared[1]) - 1)} and ${name(Number(shared[2]) - 1)} share one key, so the chain counts them once`, tag: "Cross-Check" }
      : r.waitingForProposer
        ? { ring: "wait", text: "The proposer hasn't signed it yet", tag: "Cross-Check" }
        : good.length
          ? { ring: "pass", text: `Nobody changed it since ${names(good)} signed`, tag: "Cross-Check" }
          : { ring: "idle", text: "Nobody has signed yet. You'd be first", tag: "Cross-Check" },
    r.chainAgrees
      ? { ring: "pass", text: "The chain reads it the same way", tag: "Chain check" }
      : { ring: "fail", text: "The chain reads it differently", tag: "Chain check" },
  ];
}

/** One plain line for why the phone said no. */
function plainStop(r: Review): string {
  const c = caughtBy(r);
  if (r.refusals.some((x) => /have the same post-quantum key/.test(x))) return "Two members share one key, so the chain counts their signatures once.";
  if (c.includes("Intent Lock") || c.includes("Cross-Check")) return "Someone changed this payment after it was written.";
  if (c.includes("Chain check")) return "The chain would read it differently from what you see here.";
  if (c.includes("Proposal id")) return "This isn't the payment in the link or code you opened.";
  return "A check failed.";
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
