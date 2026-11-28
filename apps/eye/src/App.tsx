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
import { loadDemo, clearDemo, demoPost, botNotes, type DemoState } from "./demo.ts";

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
        <strong>Argus Eye</strong>
        <span className="muted">testnet · {CHAIN_ID}</span>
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
  const [busy, setBusy] = useState(false);
  if (settings.demo) {
    const attack = async () => {
      setErr("");
      setBusy(true);
      try {
        const a = await demoPost(settings.relay, "/demo/attack", { address: me.address });
        botNotes.set(a.id, { signed: !a.botBRefused, reasons: a.botBReasons, attack: { proposer: a.botA } });
        onOpen(a.id);
      } catch (e: any) {
        setErr(e.message);
      } finally {
        setBusy(false);
      }
    };
    return (
      <section>
        <p className="warn">DEMO ONLY. Judge Mode on testnet. Your test key is unencrypted in this browser.</p>
        <h1>Your demo treasury</h1>
        <p>You and 2 bots. 2 of 3 must sign, with ML-DSA-87. The bots run the same checks as your phone and sign only small payments you propose.</p>
        <p className="mono small"><a href={`${EXPLORER}/account/${settings.treasury}`} target="_blank" rel="noreferrer">{settings.treasury}</a></p>
        <h2>1. Send a test payment</h2>
        <p>You propose 0.01 QOR. Your phone writes the intent, you sign, a bot checks and signs, and it goes on chain.</p>
        <button onClick={onPay}>Send a test payment</button>
        <h2>2. Try the attack</h2>
        <p>A hacked relay sends you a payment where the recipient was swapped after a bot signed it. See what your phone does.</p>
        <button className="secondary" disabled={busy} onClick={attack}>{busy ? "Getting the tampered proposal…" : "Try the attack"}</button>
        {err && <p className="bad">{err}</p>}
        <p className="muted small">Your address: {me.address}</p>
        <button className="link" onClick={onLeaveDemo}>Leave the demo</button>
      </section>
    );
  }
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

  useEffect(() => {
    let cancelled = false;
    const chain = new ChainSocket(settings.node);
    chainRef.current = chain;
    reviewProposal({ id, relay, chain, chainId: CHAIN_ID, me })
      .then((r) => {
        if (cancelled) return;
        setReview(r);
        if (r.alreadySignedRound1) setStage("waiting");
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

  if (err && !review) return <section><h1>Cannot open this proposal</h1><p className="bad">{err}</p><button className="secondary" onClick={onClose}>Back</button></section>;
  if (!review) return <section><p>Checking the proposal with the chain…</p></section>;
  const r = review;
  const contacts = loadContacts();
  const memberName = (slot: number) => {
    const a = r.memberSet.members[slot];
    if (settings.demo && slot !== r.slot) return `Bot (member ${slot + 1})`;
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
  return (
    <section>
      <h1>{r.ok ? (r.iAmProposer && !r.alreadySignedRound1 ? "Is this what you meant?" : "Check before you sign") : r.waitingForProposer ? "Not ready yet" : "Do not sign"}</h1>
      {r.sealed && <p className="good">Sealed. Only this treasury's members can read this proposal. The relay only stores scrambled data.</p>}
      {!r.ok && <div className={`box ${r.waitingForProposer ? "warn" : "bad"}`}>{r.refusals.map((x, i) => <p key={i}>{x}</p>)}</div>}
      {settings.demo && botNotes.get(r.record.id)?.attack && (
        <div className="box warn">
          <p><strong>What the hacked relay did.</strong> Bot (member {botNotes.get(r.record.id)!.attack!.proposer + 1}) proposed "Pay 0.05 QOR to the Argus demo funder" and signed it. Then the relay swapped the recipient for an attacker's address. It kept the honest intent and the bot's signature, hoping you would not look.</p>
        </div>
      )}
      {settings.demo && !r.ok && !r.waitingForProposer && <p className="good">This is the attack. Your phone caught it without trusting the relay. Nothing was signed and the money stays put.</p>}
      {settings.demo && botNotes.get(r.record.id) && (() => {
        const n = botNotes.get(r.record.id)!;
        return (
          <div className={`box ${n.signed ? "" : "bad"}`}>
            <p><strong>{n.signed ? "A bot checked it and signed." : "The other bot checked it too, and refused."}</strong></p>
            {n.reasons.map((x, i) => <p key={i} className="small">{x}</p>)}
          </div>
        );
      })()}

      {r.intent && (
        <>
          <h2>Intent Lock</h2>
          <div className="box">
            <p className="muted small">{r.iAmProposer ? "Your intent, made from the transaction:" : `${memberName(r.intent.proposer)} signed this intent:`}</p>
            <p className="intent">{r.intent.sentence}</p>
            {r.intent.label && <p className="muted small">To (their words): {r.intent.label}</p>}
            {r.intent.reason && <p className="muted small">Why (their words): {r.intent.reason}</p>}
          </div>
          {!r.refusals.some((x) => x.includes("signed intent says") || x.includes("No signed intent")) && <p className="good">The transaction does exactly this. Checked on this phone.</p>}
        </>
      )}

      {r.crossCheck.length > 0 && (
        <>
          <h2>Cross-Check</h2>
          {r.crossCheck.map((c) => (
            <p key={c.slot} className={c.ok ? "good" : "bad"}>
              {c.ok ? `${memberName(c.slot)} signed exactly these bytes. Verified (ML-DSA-87).` : `${memberName(c.slot)}: the signature does not match these bytes.`}
            </p>
          ))}
        </>
      )}

      <h2>What it does</h2>
      <ul className="facts">{r.english.map((e, i) => <li key={i}>{e}</li>)}</ul>
      {r.summary.memo && <p className="muted">Memo: {r.summary.memo}</p>}
      <p className="muted">Fee: {r.fee}</p>

      {r.flags.length > 0 && (
        <div className={`box ${r.critical ? "bad" : "warn"}`}>
          {r.flags.map((f, i) => <p key={i}><strong>{f.level}: {f.title}.</strong> {f.why}</p>)}
        </div>
      )}

      <h2>Second opinion</h2>
      <p className={r.chainAgrees ? "good" : "bad"}>
        {r.chainAgrees ? "QoreChain reads these exact bytes the same way." : "QoreChain reads this differently. Do not sign."}
      </p>
      <details><summary>What the chain shows ({r.chainLines.filter((s) => !s.expert).length} lines)</summary>
        <pre className="chainlines">{r.chainLines.filter((s) => !s.expert).map((s) => `${"  ".repeat(s.indent)}${s.title}${s.title ? ": " : ""}${s.content}`).join("\n")}</pre>
      </details>

      <details>
        <summary>Extra check: compare words with the other signers (optional)</summary>
        <p className="fingerprint">{r.fingerprint.words.join(" ")}</p>
        <p className="muted mono small">{r.fingerprint.shortHex}</p>
        <p className="muted small">Your phone already checks the intent and every signature itself. These words are a second check you can do by voice.</p>
      </details>

      <p className="muted small">Treasury {r.proposal.treasury}, transaction #{r.proposal.sequence}. {r.slot >= 0 ? `You are member ${r.slot + 1} of ${r.memberSet.publicKeys.length}; ` : ""}{r.memberSet.threshold} of {r.memberSet.publicKeys.length} must sign. Post-quantum signatures so far: {Object.keys(r.record.pq).length}.</p>

      {stage === "review" && r.ok && (
        <>
          {r.critical && (
            <label>Type <strong>{CRITICAL_PHRASE}</strong> to sign anyway
              <input value={phrase} onChange={(e) => setPhrase(e.target.value)} autoCapitalize="none" autoComplete="off" />
            </label>
          )}
          <button onClick={sign} disabled={r.critical && phrase.trim() !== CRITICAL_PHRASE}>{r.iAmProposer ? "Yes, this is what I meant. Sign it" : "Sign with my post-quantum key"}</button>
        </>
      )}
      {stage === "signing" && <p>Signing (ML-DSA-87)…</p>}
      {stage === "waiting" && (
        <>
          <p className="good">Signed. Waiting for the others… {note}</p>
          <button className="secondary" onClick={share}>Send the link to the other signer</button>
          <p className="muted small mono">{link}</p>
        </>
      )}
      {stage === "done" && (
        <p className="good">{note}{" "}
          {(sentHash || r.record.broadcast?.hash) && <a href={`${EXPLORER}/tx/${sentHash || r.record.broadcast?.hash}`} target="_blank" rel="noreferrer">View on explorer</a>}
        </p>
      )}
      {err && <p className="bad">{err}</p>}
      <button className="secondary" onClick={onClose}>Close</button>
    </section>
  );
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
