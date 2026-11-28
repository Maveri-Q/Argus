// New payment, made on the proposer's own phone. The phone builds the transaction itself, writes the intent
// sentence from it (Intent Lock), and seals it to every member if it can. Nothing here trusts the dashboard.
import { useEffect, useState } from "react";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { fromBech32 } from "@cosmjs/encoding";
import {
  ChainSocket, RelayClient, fetchAccount, fetchMemberSet, buildProposal, decodeMessage, intentSentence, intentMemo, sealForMembers,
  type ChainAccount, type ChainMemberSet, type MemberKeys,
} from "@argus/core";
import { loadContacts, saveContacts, type Contact } from "./contacts.ts";
import { CHAIN_ID, type Settings } from "./settings.ts";

const SEND_GAS = 350_000n;

function toUqor(amount: string): string {
  if (!/^\d+(\.\d{1,6})?$/.test(amount.trim())) throw new Error("Amount: a number of QOR, up to 6 decimals.");
  const [w, f = ""] = amount.trim().split(".");
  const u = BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
  if (u <= 0n) throw new Error("Amount must be more than 0.");
  return u.toString();
}

export function NewPayment({ me, settings, onCreated, onBack }: { me: MemberKeys; settings: Settings; onCreated: (id: string) => void; onBack: () => void }) {
  const [t, setT] = useState<{ acc: ChainAccount; ms: ChainMemberSet; slot: number; addrs: string[] } | null>(null);
  const [contacts, setContacts] = useState<Contact[]>(loadContacts());
  // Judge Mode: a ready-made test payment back to the demo funder. Not sealed: the bots have no encryption keys.
  const demo = settings.demo;
  const [to, setTo] = useState(demo?.funder ?? "");
  const [label, setLabel] = useState(demo ? "Argus demo funder" : "");
  const [amount, setAmount] = useState(demo ? "0.01" : "");
  const [reason, setReason] = useState(demo ? "judge test" : "");
  const [cosigner, setCosigner] = useState(-1);
  const [sealed, setSealed] = useState(!demo);
  const [preview, setPreview] = useState<{ sentence: string; memo: string } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const c = new ChainSocket(settings.node);
    (async () => {
      const acc = await fetchAccount(c, settings.treasury);
      const ms = await fetchMemberSet(c, settings.treasury);
      if (!acc.multisig || !ms) throw new Error("This treasury has no multisig on chain yet.");
      const addrs = ms.members;
      const slot = addrs.indexOf(me.address);
      if (slot < 0) throw new Error("You are not a member of this treasury, so you cannot propose payments from it.");
      setT({ acc, ms, slot, addrs });
      setCosigner(addrs.findIndex((_, i) => i !== slot));
    })().catch((e) => setErr(e.message)).finally(() => c.close());
  }, []);

  const pick = (address: string) => {
    setTo(address);
    setLabel(contacts.find((c) => c.address === address)?.name ?? "");
    setPreview(null);
  };

  const check = () => {
    setErr("");
    setPreview(null);
    try {
      if (!t) return;
      let prefix = "";
      try { prefix = fromBech32(to.trim(), 90).prefix; } catch { /* below */ }
      if (prefix !== "qor") throw new Error("That is not a QoreChain address (qor1…). Check it for typos.");
      const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: settings.treasury, toAddress: to.trim(), amount: [{ denom: "uqor", amount: toUqor(amount) }] }).finish() };
      const sentence = intentSentence([decodeMessage(msg.typeUrl, msg.value)], settings.treasury)!;
      setPreview({ sentence, memo: intentMemo({ proposer: t.slot, sentence, label, reason }) });
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const create = async () => {
    if (!t || !preview) return;
    setErr("");
    setBusy(true);
    const c = new ChainSocket(settings.node);
    try {
      if (cosigner < 0 || cosigner === t.slot) throw new Error("Pick who gives the final signature with you.");
      const msg = { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: MsgSend.encode({ fromAddress: settings.treasury, toAddress: to.trim(), amount: [{ denom: "uqor", amount: toUqor(amount) }] }).finish() };
      const p = buildProposal({
        chainId: CHAIN_ID, treasury: settings.treasury, multisig: t.acc.multisig!, accountNumber: t.acc.accountNumber, sequence: t.acc.sequence,
        messages: [msg], memo: preview.memo, gas: SEND_GAS, classicalSigners: [t.slot, cosigner].sort((a, b) => a - b),
        title: `Pay ${amount} QOR${label ? " to " + label : ""}`,
      });
      const relay = new RelayClient(settings.relay);
      const { id } = sealed ? await relay.createSealed(await sealForMembers(p, t.ms, relay, c)) : await relay.create(p);
      if (!demo && label.trim() && !contacts.some((x) => x.address === to.trim())) {
        const next = [...contacts, { name: label.trim(), address: to.trim() }];
        saveContacts(next);
        setContacts(next);
      }
      onCreated(id);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      c.close();
      setBusy(false);
    }
  };

  if (!t) return <section><h1>New payment</h1>{err ? <p className="bad">{err}</p> : <p>Reading the treasury from the chain…</p>}<button className="secondary" onClick={onBack}>Back</button></section>;
  return (
    <section>
      <h1>New payment</h1>
      <p className="muted small">From the treasury {settings.treasury.slice(0, 14)}…. You are member {t.slot + 1}. {t.ms.threshold} of {t.addrs.length} must sign.</p>
      {contacts.length > 0 && (
        <label>Pay a contact
          <select value={contacts.some((c) => c.address === to) ? to : ""} onChange={(e) => pick(e.target.value)}>
            <option value="">Choose…</option>
            {contacts.map((c) => <option key={c.address} value={c.address}>{c.name}</option>)}
          </select>
        </label>
      )}
      <label>Address
        <input value={to} onChange={(e) => { setTo(e.target.value); setPreview(null); }} placeholder="qor1…" autoCapitalize="none" spellCheck={false} />
      </label>
      <label>{demo ? "Name for this person (optional)" : "Name for this person (optional, saved to your contacts)"}
        <input value={label} onChange={(e) => { setLabel(e.target.value); setPreview(null); }} placeholder="Bob (designer)" />
      </label>
      <label>Amount (QOR)
        <input value={amount} onChange={(e) => { setAmount(e.target.value); setPreview(null); }} inputMode="decimal" placeholder="500" />
      </label>
      <label>Reason (optional)
        <input value={reason} onChange={(e) => { setReason(e.target.value); setPreview(null); }} placeholder="logo work" />
      </label>
      <label>Who signs the final round with you
        <select value={cosigner} onChange={(e) => setCosigner(Number(e.target.value))}>
          {t.addrs.map((a, i) => i !== t.slot && <option key={a} value={i}>Member {i + 1}: {demo ? "Bot (demo stand-in; real treasuries have no bots)" : contacts.find((c) => c.address === a)?.name ?? a.slice(0, 14) + "…"}</option>)}
        </select>
      </label>
      {demo ? <p className="muted small">Judge Mode: not sealed, so the bots can read it. Change the address or amount if you like (bots sign up to 0.1 QOR).</p> : (
        <label className="row">
          <input type="checkbox" checked={sealed} onChange={(e) => setSealed(e.target.checked)} />
          <span>Seal it, so only members can read it</span>
        </label>
      )}
      {!preview && <button onClick={check}>Next</button>}
      {preview && (
        <>
          <div className="box">
            <p><strong>Your intent</strong> (made from the transaction itself):</p>
            <p className="intent">{preview.sentence}</p>
            {label.trim() && <p className="muted small">To: {label.trim()}</p>}
            {reason.trim() && <p className="muted small">Why: {reason.trim()}</p>}
          </div>
          <p className="muted small">Next, your phone checks it with the chain. Then you sign it. Every other member's phone will check the transaction against this sentence.</p>
          <button disabled={busy} onClick={create}>{busy ? "Creating…" : "Create and check it"}</button>
        </>
      )}
      {err && <p className="bad">{err}</p>}
      <button className="secondary" onClick={onBack}>Back</button>
    </section>
  );
}
