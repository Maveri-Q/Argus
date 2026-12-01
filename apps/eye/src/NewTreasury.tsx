// A new treasury, from the members' own phones. No script, no one typing addresses.
//   1. Invite: the organiser shares a link from the dashboard. Each member opens it here and taps "Add me". The phone
//      signs the request with its post-quantum key, so no one can add a stranger.
//   2. The organiser closes the list. This phone rebuilds the treasury address from every member's keys on chain.
//   3. Any member sends the new address a little QOR, so it exists on chain.
//   4. A member starts the setup: one transaction that registers every member's post-quantum key. The agreed members
//      sign it here, and the last signature sends it. From then on, every payment needs post-quantum signatures.
// The rules live in packages/argus-core/src/setup.ts.
import { useEffect, useRef, useState } from "react";
import {
  ChainSocket, RelayClient, fetchMemberOnChain, planTreasury, fetchBalances, fetchMemberSet, fetchBaseAccount, buildSetupProposal,
  reviewSetup, approveSetup, fundTreasury, signRoomJoin, isSetup, SETUP_MIN_FUNDING_UQOR,
  type MemberKeys, type Room, type SetupReview, type MemberOnChain,
} from "@argus/core";
import { CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";

const FUND_UQOR = 500_000n;
const qor = (u: bigint | string) => `${(Number(u) / 1e6).toFixed(2)} QOR`;
const short = (a: string) => `${a.slice(0, 10)}…${a.slice(-6)}`;

/** Find this treasury's open setup on the relay, if a member has started one. */
async function findSetup(relay: RelayClient, treasury: string): Promise<string | null> {
  const list = await relay.list(treasury).catch(() => []);
  for (const p of list.filter((x: any) => !x.broadcast).slice(0, 10)) {
    const rec = await relay.get(p.id).catch(() => null);
    if (rec && isSetup(rec.proposal)) return p.id;
  }
  return null;
}

export function RoomView({ roomId, me, settings, onUseTreasury, onJoin, onBack }: {
  roomId: string; me: MemberKeys; settings: Settings; onUseTreasury: (t: string) => void; onJoin: () => void; onBack: () => void;
}) {
  const relay = useRef(new RelayClient(settings.relay)).current;
  const [room, setRoom] = useState<Room | null>(null);
  const [mine, setMine] = useState<MemberOnChain | null>(null);
  const [check, setCheck] = useState<{ ok: boolean; problems: string[]; members: MemberOnChain[] } | null>(null);
  const [chainState, setChainState] = useState<{ balance: bigint; myBalance: bigint; done: boolean } | null>(null);
  const [setupId, setSetupId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);

  // Poll the room and the chain. Everything about the treasury is read from the chain, never from the relay.
  useEffect(() => {
    let stop = false;
    const c = new ChainSocket(settings.node);
    (async () => {
      try {
        const r = await relay.room(roomId);
        if (stop) return;
        setRoom(r);
        if (!mine) setMine(await fetchMemberOnChain(c, me.address));
        if (r.plan) {
          const members = await Promise.all(r.plan.members.map((a) => fetchMemberOnChain(c, a)));
          const plan = planTreasury(members, r.plan.threshold);
          const problems = [...plan.problems];
          if (plan.key && plan.key.address !== r.plan.treasury) problems.push("The relay's treasury address does not match the members' keys on chain. Do not use it.");
          if (!r.plan.members.includes(me.address)) problems.push("You are not on this treasury's member list.");
          setCheck({ ok: problems.length === 0, problems, members });
          if (problems.length === 0) {
            const [bal, myBal, ms] = await Promise.all([fetchBalances(c, r.plan.treasury), fetchBalances(c, me.address), fetchMemberSet(c, r.plan.treasury)]);
            const amt = (b: { denom: string; amount: string }[]) => BigInt(b.find((x) => x.denom === "uqor")?.amount ?? "0");
            setChainState({ balance: amt(bal), myBalance: amt(myBal), done: Boolean(ms) });
            if (!ms) setSetupId(await findSetup(relay, r.plan.treasury));
          }
        }
        setErr("");
      } catch (e: any) {
        if (!stop) setErr(e.message);
      } finally {
        c.close();
      }
    })();
    const t = setTimeout(() => !stop && setTick((x) => x + 1), 5000);
    return () => { stop = true; clearTimeout(t); };
  }, [tick]);

  const run = async (what: string, f: (c: ChainSocket) => Promise<unknown>) => {
    setBusy(what);
    setErr("");
    const c = new ChainSocket(settings.node);
    try {
      await f(c);
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      c.close();
      setBusy("");
    }
  };

  const addMe = () => run("join", async () => setRoom(await relay.joinRoom(roomId, me.address, signRoomJoin(CHAIN_ID, roomId, me))));
  const fund = () => run("fund", (c) => fundTreasury(c, CHAIN_ID, me, room!.plan!.treasury, FUND_UQOR));
  const start = () => run("start", async (c) => {
    const plan = room!.plan!;
    const acc = await fetchBaseAccount(c, plan.treasury);
    if (!acc) throw new Error("The treasury has no QOR yet.");
    // This phone signs, plus the members who joined the invite first (they are the most likely to be around).
    const order = [me.address, ...room!.members.filter((a) => a !== me.address)];
    const signers = order.slice(0, plan.threshold).map((a) => plan.members.indexOf(a));
    const p = buildSetupProposal({ chainId: CHAIN_ID, members: check!.members, threshold: plan.threshold, accountNumber: acc.accountNumber, sequence: acc.sequence, signers });
    setSetupId((await relay.createSetup(p)).id);
  });

  if (!room) return <section><h1>New treasury</h1>{err ? <p className="bad">{err}</p> : <p>Opening the invite…</p>}<button className="secondary" onClick={onBack}>Back</button></section>;
  const inList = room.members.includes(me.address);

  return (
    <section>
      <h1>New treasury</h1>
      {!room.plan && (
        <>
          <p>Someone is setting up a shared treasury. Each member adds themselves from their own phone.</p>
          <h2>Who is in so far</h2>
          {room.members.length === 0 && <p className="muted">No one yet.</p>}
          <ul className="plain">{room.members.map((a) => <li key={a} className="mono small">{a}{a === me.address ? " (you)" : ""}</li>)}</ul>
          {inList ? (
            <p className="good">You are on the list. Waiting for the organiser to close it. This page updates by itself.</p>
          ) : mine?.problem ? (
            <>
              <p className="warn">This phone {mine.problem}</p>
              <button onClick={onJoin}>Finish joining first</button>
            </>
          ) : (
            <button disabled={!mine || !!busy} onClick={addMe}>{busy === "join" ? "Adding…" : "Add me to this treasury"}</button>
          )}
          {!inList && <p className="muted small">Your phone signs this request with its post-quantum key. The relay checks it against the chain, so no one else can add you, or add someone in your name.</p>}
        </>
      )}

      {room.plan && check && !check.ok && (
        <div className="box">
          <p className="bad"><strong>Do not use this treasury.</strong></p>
          {check.problems.map((p) => <p key={p} className="bad small">{p}</p>)}
        </div>
      )}

      {room.plan && check?.ok && (
        <>
          <p>A treasury for {room.plan.members.length} people. Every payment needs <strong>{room.plan.threshold} of {room.plan.members.length}</strong> signatures.</p>
          <p className="muted small">Address, rebuilt on this phone from every member's keys on chain</p>
          <p className="mono small">{room.plan.treasury}</p>
          <ul className="plain">{room.plan.members.map((a) => <li key={a} className="mono small">{short(a)}{a === me.address ? " (you)" : ""}</li>)}</ul>

          {chainState?.done && (
            <div className="box">
              <p className="good"><strong>The treasury is set up.</strong> Its post-quantum member set is on chain.</p>
              {settings.treasury === room.plan.treasury
                ? <p className="good small">This phone uses it.</p>
                : <button onClick={() => onUseTreasury(room.plan!.treasury)}>Use this treasury on this phone</button>}
            </div>
          )}

          {chainState && !chainState.done && chainState.balance < SETUP_MIN_FUNDING_UQOR && (
            <>
              <h2>Give it its first QOR</h2>
              <p>The new address needs a little QOR to pay for its setup. Any member can send it. It stays in the treasury.</p>
              <p className="muted small">You have {qor(chainState.myBalance)}.</p>
              <button disabled={!!busy || chainState.myBalance < FUND_UQOR + 100_000n} onClick={fund}>{busy === "fund" ? "Sending…" : `Send ${qor(FUND_UQOR)} from my account`}</button>
              {chainState.myBalance < FUND_UQOR + 100_000n && <p className="warn small">Not enough QOR on this phone's account. Ask another member to send it.</p>}
            </>
          )}

          {chainState && !chainState.done && chainState.balance >= SETUP_MIN_FUNDING_UQOR && (
            setupId
              ? <SetupSign id={setupId} me={me} settings={settings} onUseTreasury={onUseTreasury} />
              : (
                <>
                  <h2>Set it up</h2>
                  <p>It holds {qor(chainState.balance)}. One transaction now registers every member's post-quantum key. {room.plan.threshold} members sign it.</p>
                  <button disabled={!!busy} onClick={start}>{busy === "start" ? "Starting…" : "Start the setup"}</button>
                </>
              )
          )}
          {!chainState && <p>Reading the chain…</p>}
        </>
      )}

      {err && <p className="bad">{err}</p>}
      <button className="secondary" onClick={onBack}>Back</button>
    </section>
  );
}

/** Review and sign a setup. Opened from an invite, or from a #/p/<id> link. */
export function SetupSign({ id, me, settings, onUseTreasury }: { id: string; me: MemberKeys; settings: Settings; onUseTreasury: (t: string) => void }) {
  const relay = useRef(new RelayClient(settings.relay)).current;
  const [r, setR] = useState<SetupReview | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [hash, setHash] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let stop = false;
    const c = new ChainSocket(settings.node);
    (async () => {
      try {
        let rv = await reviewSetup({ id, relay, chain: c, chainId: CHAIN_ID, me });
        // Already signed: keep going. When the last signature is in, the relay holds the full tx; send it.
        if (rv.ok && rv.alreadySigned && rv.record.txBytes && !rv.record.broadcast) {
          const out = await approveSetup(rv, me, relay, c);
          if (out.hash) setHash(out.hash);
          rv = await reviewSetup({ id, relay, chain: c, chainId: CHAIN_ID, me });
        }
        if (!stop) { setR(rv); setErr(""); }
      } catch (e: any) {
        if (!stop) setErr(e.message);
      } finally {
        c.close();
      }
    })();
    const t = setTimeout(() => !stop && setTick((x) => x + 1), 5000);
    return () => { stop = true; clearTimeout(t); };
  }, [tick]);

  const sign = async () => {
    if (!r) return;
    setBusy(true);
    setErr("");
    const c = new ChainSocket(settings.node);
    try {
      const out = await approveSetup(r, me, relay, c);
      if (out.hash) setHash(out.hash);
      setTick((x) => x + 1);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      c.close();
      setBusy(false);
    }
  };

  if (!r) return <>{err ? <p className="bad">{err}</p> : <p>Checking the setup against the chain…</p>}</>;
  const signed = r.proposal.classicalSigners.filter((s) => r.record.classical[String(s)]);
  const txHash = hash || r.record.broadcast?.hash;
  return (
    <div className="box">
      <h2>Set up the treasury</h2>
      <p>Register the post-quantum keys of {r.members.length} members. After this, every payment needs {r.threshold} post-quantum signatures.</p>
      <p className="muted small">Treasury</p>
      <p className="mono small">{r.proposal.treasury}</p>
      <p className="muted small">Check that these 4 words are the same on every member's phone</p>
      <p className="fingerprint">{r.fingerprint.words.join(" ")}</p>
      <p className="muted small">Fee {r.fee}.</p>
      <p className="small">Signing: {r.proposal.classicalSigners.map((s) => `${short(r.members[s])}${s === r.slot ? " (you)" : ""}${r.record.classical[String(s)] ? " ✓" : ""}`).join(", ")}</p>

      {r.done ? (
        <>
          <p className="good"><strong>Done. The member set is on chain.</strong></p>
          {txHash && <p className="small"><a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">View the transaction</a></p>}
          {settings.treasury !== r.proposal.treasury && <button onClick={() => onUseTreasury(r.proposal.treasury)}>Use this treasury on this phone</button>}
        </>
      ) : !r.ok ? (
        <>
          <p className="bad"><strong>Do not sign.</strong></p>
          {r.refusals.map((x) => <p key={x} className="bad small">{x}</p>)}
        </>
      ) : (
        <>
          <p className="good small">Every check passed on this phone: the keys are each member's keys on chain, the address is theirs, and the only thing it does is register them.</p>
          {!r.inSignerSet && <p>You do not need to sign this one. The members above do.</p>}
          {r.inSignerSet && !r.alreadySigned && <button disabled={busy} onClick={sign}>{busy ? "Signing…" : "Sign the setup"}</button>}
          {r.alreadySigned && <p className="good">You signed. {r.threshold - signed.length > 0 ? `Waiting for ${r.threshold - signed.length} more.` : "Sending…"}</p>}
        </>
      )}
      {err && <p className="bad">{err}</p>}
    </div>
  );
}
