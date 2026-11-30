// Judge Mode home (DEMO ONLY): the demo treasury's members (bots clearly labelled), a test payment, and
// "Be the hacker": the judge picks what to change in a proposal a bot signed. The relay serves the changed one,
// and this phone fetches it fresh and checks it like any member's phone.
import { useEffect, useState } from "react";
import { ChainSocket, fetchMemberSet, DEMO_TAMPERS, type DemoTamper, type MemberKeys } from "@argus/core";
import { demoPost, botNotes, FALLBACK } from "./demo.ts";
import { EXPLORER, type Settings } from "./settings.ts";

export const BOT_LABEL = "The bots are demo stand-ins. Real Argus treasuries have no bots.";

export function DemoHome({ me, settings, onOpen, onPay, onLeave }: { me: MemberKeys; settings: Settings; onOpen: (id: string) => void; onPay: () => void; onLeave: () => void }) {
  const [members, setMembers] = useState<string[] | null>(null);
  const [change, setChange] = useState<DemoTamper>("recipient");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("5");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = new ChainSocket(settings.node);
    fetchMemberSet(c, settings.treasury).then((ms) => setMembers(ms?.members ?? []), () => setMembers([])).finally(() => c.close());
  }, [settings.treasury]);

  const tamper = async () => {
    setErr("");
    setBusy(true);
    try {
      const body: any = { address: me.address, change };
      if ((change === "recipient" || change === "recipient+intent") && to.trim()) body.to = to.trim();
      if (change === "amount") {
        if (!/^\d+(\.\d{1,6})?$/.test(amount.trim())) throw new Error("Amount: a number of QOR, up to 6 decimals.");
        const [w, f = ""] = amount.trim().split(".");
        body.uqor = (BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"))).toString();
      }
      const a = await demoPost(settings.relay, "/demo/tamper", body);
      botNotes.set(a.id, { signed: false, reasons: a.botBReasons, attack: { proposer: a.botA, otherBot: a.botB, change: a.change, checksPassed: a.botBChecksPassed, checkRefusals: a.botBRefusals } });
      onOpen(a.id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="demo-home">
      <p className="chip">Demo only · testnet · your test key is kept in this browser without a password</p>
      <h1>Your demo treasury</h1>
      <p className="soft">2 of 3 members must sign, with ML-DSA-87.</p>

      <div className="demo-grid">
        <div className="pane members-pane">
          <p className="lead">Members</p>
          {members === null && <p className="muted">Reading the members from the chain…</p>}
          {members?.map((a, i) => (
            <div className="member" key={a}>
              <i className={a === me.address ? "av me" : "av"}>{a === me.address ? "You" : i + 1}</i>
              <div>
                <p className="who">{a === me.address ? "You" : `Bot ${i + 1}`}{a !== me.address && <span className="tagchip">demo stand-in</span>}</p>
                <p className="addr">{a}</p>
              </div>
            </div>
          ))}
          <p className="small muted note">{BOT_LABEL}</p>
          <a className="treasury" href={`${EXPLORER}/account/${settings.treasury}`} target="_blank" rel="noreferrer">
            <span>Treasury</span><span className="addr">{settings.treasury}</span>
          </a>
        </div>

        <div className="demo-steps">
          <div className="pane step">
            <p className="lead">Step 1</p>
            <h2>Send a test payment</h2>
            <p className="soft">You propose 0.01 QOR. Your phone writes down what it does, you approve, a bot checks and signs, and it goes on chain.</p>
            <button onClick={onPay}>Send a test payment</button>
          </div>

          <div className="pane step">
            <p className="lead">Step 2</p>
            <h2>Be the hacker</h2>
            <p className="soft">A bot proposes "Pay 0.05 QOR to the Argus demo funder" and signs it. You play a hacked relay: pick what to change. Your phone then checks it like any member's phone.</p>
            <div className="options">
              {DEMO_TAMPERS.map((t) => (
                <label key={t.id} className={`option ${change === t.id ? "on" : ""}`}>
                  <input type="radio" name="tamper" checked={change === t.id} onChange={() => setChange(t.id)} />
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
            {(change === "recipient" || change === "recipient+intent") && (
              <label>New recipient (optional; empty = a made-up attacker address)
                <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="qor1…" autoCapitalize="none" spellCheck={false} />
              </label>
            )}
            {change === "amount" && (
              <label>New amount (QOR)
                <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
              </label>
            )}
            <button className="danger" disabled={busy} onClick={tamper}>{busy ? "The relay is changing it…" : "Tamper with this"}</button>
            {err && <p className="bad">{err} {FALLBACK}</p>}
          </div>
        </div>
      </div>

      <p className="muted small">Your address: <span className="mono">{me.address}</span></p>
      <button className="link" onClick={onLeave}>Leave the demo</button>
    </section>
  );
}
