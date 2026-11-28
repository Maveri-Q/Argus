// Join a treasury: put this phone's keys on chain, so a treasury can add it as a member.
// Same code as scripts/19-join.ts (packages/argus-core/src/join.ts). Everything goes over the RPC WebSocket.
import { useEffect, useState } from "react";
import { ChainSocket, RelayClient, joinStatus, registerPqKey, registerKemKey, publishCard, type JoinStatus, type MemberKeys } from "@argus/core";
import { CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";

const MIN_UQOR = 300_000n; // two registrations cost about 0.12 QOR; ask for a little more

export function Join({ me, settings, onBack }: { me: MemberKeys; settings: Settings; onBack: () => void }) {
  const [st, setSt] = useState<JoinStatus | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [txs, setTxs] = useState<{ what: string; hash: string }[]>([]);
  const relay = new RelayClient(settings.relay);

  const refresh = async () => {
    setErr("");
    const c = new ChainSocket(settings.node);
    try {
      setSt(await joinStatus(c, relay, me));
    } catch (e: any) {
      setErr(`Could not read the chain: ${e.message}`);
    } finally {
      c.close();
    }
  };
  useEffect(() => { refresh(); }, []);

  const run = async (what: string, f: (c: ChainSocket) => Promise<string | void>) => {
    setErr("");
    setBusy(what);
    const c = new ChainSocket(settings.node);
    try {
      const hash = await f(c);
      if (hash) setTxs((t) => [...t, { what, hash }]);
      setSt(await joinStatus(c, relay, me));
    } catch (e: any) {
      setErr(e.message);
    } finally {
      c.close();
      setBusy("");
    }
  };

  const copy = async () => {
    try {
      if ((navigator as any).share) await (navigator as any).share({ title: "My Argus address", text: me.address });
      else { await navigator.clipboard.writeText(me.address); setErr(""); }
    } catch { /* cancelled */ }
  };

  const done = (s: string) => s === "matches";
  const ready = st && st.uqor >= MIN_UQOR;
  const all = st && done(st.pqKey) && done(st.kemKey) && done(st.card);
  return (
    <section>
      <h1>Join a treasury</h1>
      <p>Put this phone's keys on chain. Then the treasury's members can add you.</p>
      <p className="muted small">Your address</p>
      <p className="mono small">{me.address}</p>
      <button className="secondary" onClick={copy}>Share my address</button>

      {!st && !err && <p>Reading the chain…</p>}
      {st && (
        <>
          <h2>1. Get a little QOR for fees</h2>
          {st.uqor >= MIN_UQOR ? (
            <p className="good">Done. This address has {(Number(st.uqor) / 1e6).toFixed(2)} QOR.</p>
          ) : (
            <p className="warn">
              This address has {(Number(st.uqor) / 1e6).toFixed(2)} QOR. Ask a treasury member to send it 1 QOR (testnet), or use the QoreChain faucet.
              Then tap "Check again".
            </p>
          )}

          <h2>2. Register your post-quantum signing key</h2>
          {st.pqKey === "matches" && <p className="good">Done. The chain holds this phone's ML-DSA-87 key.</p>}
          {st.pqKey === "different" && <p className="bad">This address already has a different ML-DSA-87 key on chain. This phone cannot sign for it. Use the recovery phrase that made it.</p>}
          {st.pqKey === "missing" && <button disabled={!ready || !!busy} onClick={() => run("ML-DSA-87 key", (c) => registerPqKey(c, CHAIN_ID, me))}>{busy === "ML-DSA-87 key" ? "Registering…" : "Register my ML-DSA-87 key"}</button>}

          <h2>3. Register your encryption key</h2>
          <p className="muted small">So sealed proposals can be encrypted to you (ML-KEM-1024).</p>
          {st.kemKey === "matches" && <p className="good">Done.</p>}
          {st.kemKey === "different" && <p className="bad">This address already has a different encryption key on chain. Sealed proposals to you would not open on this phone.</p>}
          {st.kemKey === "missing" && <button disabled={!ready || st.pqKey !== "matches" || !!busy} onClick={() => run("ML-KEM-1024 key", (c) => registerKemKey(c, CHAIN_ID, me))}>{busy === "ML-KEM-1024 key" ? "Registering…" : "Register my encryption key"}</button>}

          <h2>4. Publish your card</h2>
          <p className="muted small">A public note, signed with both your keys, that says which keys are yours. The relay checks it against the chain.</p>
          {st.card === "matches" && <p className="good">Done.</p>}
          {st.card !== "matches" && <button disabled={st.kemKey !== "matches" || !!busy} onClick={() => run("card", async () => { await publishCard(relay, CHAIN_ID, me); })}>{busy === "card" ? "Publishing…" : st.card === "different" ? "Publish my card again" : "Publish my card"}</button>}

          {all && (
            <div className="box">
              <p className="good"><strong>This phone is ready to join.</strong></p>
              <p>Send your address to the treasury's members. They add you with a change that 2 of them approve. To sign treasury payments after that, open the links they send you.</p>
            </div>
          )}
        </>
      )}
      {txs.map((t) => (
        <p key={t.hash} className="small">{t.what}: <a href={`${EXPLORER}/tx/${t.hash}`} target="_blank" rel="noreferrer">{t.hash.slice(0, 10)}…</a></p>
      ))}
      {err && <p className="bad">{err}</p>}
      <button className="secondary" onClick={refresh} disabled={!!busy}>Check again</button>
      <button className="secondary" onClick={onBack}>Back</button>
    </section>
  );
}
