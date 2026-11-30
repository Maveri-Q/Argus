// Judge Mode setup (DEMO ONLY): a new test key in this browser, test QOR, your ML-DSA-87 key on chain, and a new
// 2-of-3 treasury with two Argus bots. About 30 seconds. Every step is a real testnet transaction.
import { useEffect, useRef, useState } from "react";
import { toBase64 } from "@cosmjs/encoding";
import { ChainSocket, fetchBalances, fetchPqKey, registerPqKey, type MemberKeys } from "@argus/core";
import { deriveMember, newMnemonic } from "./keys.ts";
import { loadDemo, saveDemo, demoPost, FALLBACK_URL, type DemoState } from "./demo.ts";
import { CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";

type Step = { text: string; tx?: string; state: "doing" | "done" };

export function JudgeMode({ settings, onDone, onBack }: { settings: Settings; onDone: (me: MemberKeys, d: DemoState) => void; onBack: () => void }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [err, setErr] = useState("");
  const [run, setRun] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    if (started.current === run) return;
    started.current = run;
    const c = new ChainSocket(settings.node);
    const add = (text: string) => setSteps((s) => [...s, { text, state: "doing" }]);
    const finish = (tx?: string) => setSteps((s) => s.map((x, i) => (i === s.length - 1 ? { ...x, state: "done", tx } : x)));
    (async () => {
      setErr("");
      setSteps([]);
      const status = await fetch(settings.relay.replace(/\/$/, "") + "/demo/status").then((r) => r.json()).catch(() => null);
      if (!status) throw new Error("Cannot reach the Argus relay right now.");
      if (!status.enabled) throw new Error(status.usedToday >= status.perDay
        ? `Judge Mode is paused: it made ${status.usedToday} demo treasuries today, the daily limit.`
        : "Judge Mode is paused: the demo funder is low on test QOR. The team has been told.");
      const d: DemoState = loadDemo() ?? { mnemonic: newMnemonic() };
      saveDemo(d);
      add("Making a test key in this browser");
      const me = await deriveMember(d.mnemonic);
      finish();

      add("Getting test QOR for you and your demo treasury");
      const start = await demoPost(settings.relay, "/demo/start", { address: me.address, classicalPublicKey: toBase64(me.classicalPublicKey) });
      finish(start.fundTx);

      add("Putting your post-quantum key (ML-DSA-87) on chain");
      let pqTx: string | undefined;
      if (!(await fetchPqKey(c, me.address))) {
        for (let i = 0; i < 20; i++) {
          const q = (await fetchBalances(c, me.address)).find((b) => b.denom === "uqor");
          if (q && BigInt(q.amount) > 0n) break;
          await new Promise((ok) => setTimeout(ok, 1500));
        }
        pqTx = await registerPqKey(c, CHAIN_ID, me);
      }
      finish(pqTx);

      add("Making your treasury: you and 2 bots, 2 of 3 must sign");
      const t = await demoPost(settings.relay, "/demo/treasury", { address: me.address });
      finish(t.memberSetTx);
      const st = await fetch(settings.relay.replace(/\/$/, "") + "/demo/status").then((r) => r.json()).catch(() => ({}));
      const done: DemoState = { ...d, treasury: t.treasury, funder: st.funder };
      saveDemo(done);
      onDone(me, done);
    })().catch((e) => setErr(e.message)).finally(() => c.close());
  }, [run]);

  return (
    <section>
      <h1>Judge Mode</h1>
      <p className="chip">Demo only · testnet · your test key is kept in this browser without a password. It only ever holds test QOR.</p>
      <ol className="steps">
        {steps.map((s, i) => (
          <li key={i} className={s.state === "done" ? "good" : ""}>
            {s.text}{s.state === "doing" && !err ? "…" : s.state === "done" ? ". Done." : ""}
            {s.tx && <> <a href={`${EXPLORER}/tx/${s.tx}`} target="_blank" rel="noreferrer">tx</a></>}
          </li>
        ))}
      </ol>
      {err && (
        <>
          <p className="bad">{err}</p>
          <p>Meanwhile, try <a href={FALLBACK_URL} target="_blank" rel="noreferrer">Hack Replay</a>: the real Bybit, WazirX and Radiant attack transactions, checked by Argus. No setup needed.</p>
          <button onClick={() => setRun((n) => n + 1)}>Try again</button>
        </>
      )}
      <p className="muted small">Each step is a real transaction on QoreChain testnet. The bots are the other two members. They run the same checks as your phone, and sign only payments you propose.</p>
      <button className="secondary" onClick={onBack}>Back</button>
    </section>
  );
}
