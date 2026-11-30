// The glass. A payment sits on a pane of frosted glass with a soft glow behind it: warm when every check passes,
// red when one fails. When a check fails the pane cracks in two: the top piece is what the proposer wrote, the
// piece that slips is what the bytes really do. Everything shown comes from the finished review, never a timer.
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Reveal results one by one, after they are known. The checks have already run; this only paces the telling.
 * With reduced motion, everything shows at once. */
export function useReveal(count: number, key: string, ready: boolean): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!ready) { setShown(0); return; }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(count); return; }
    setShown(0);
    let i = 0;
    const id = setInterval(() => { i++; setShown(i); if (i >= count) clearInterval(id); }, 260);
    return () => clearInterval(id);
  }, [count, key, ready]);
  return shown;
}

/** A single payment out of the treasury, read from the sentence Argus makes from the bytes ("Pay 0.01 QOR to qor1…").
 * Anything else (several coins, a contract call, a member change) is shown as the full sentence instead. */
export function parsePay(s: string): { amount: string; unit: string; to: string } | null {
  const m = s.match(/^Pay (\d+(?:\.\d+)?) (\S+) to (qor1[0-9a-z]{38,}|0x[0-9a-fA-F]{40})$/);
  return m ? { amount: m[1], unit: m[2], to: m[3] } : null;
}

/** Addresses inside a sentence, shown in full, in monospace, so they can be read character by character. */
export function withAddresses(s: string) {
  return s.split(/(qor1[0-9a-z]{38,}|0x[0-9a-fA-F]{40})/).map((part, i) => (i % 2 ? <span key={i} className="addr">{part}</span> : part));
}

/** What a sentence does, big: the amount and who gets it, or the whole sentence when it is not a plain payment. */
export function Payment({ lead, sentence, nameOf, tone }: { lead: string; sentence: string; nameOf: (addr: string) => string | undefined; tone?: "bad" }) {
  const p = parsePay(sentence);
  if (!p) return (<><p className="lead">{lead}</p><p className={`claim ${tone ?? ""}`}>{withAddresses(sentence)}</p></>);
  const name = nameOf(p.to);
  return (
    <>
      <p className="lead">{lead}</p>
      <p className={`amount ${tone ?? ""}`}>{p.amount}<span>{p.unit}</span></p>
      <p className="to">to {name ?? (tone === "bad" ? "an address nobody named" : "this address")}</p>
      <p className="addr">{p.to}</p>
    </>
  );
}

/** The pane cracks after the checks are on screen: whole first, then the lower piece slips. */
export function CrackedPane({ top, bottom }: { top: ReactNode; bottom: ReactNode }) {
  return (
    <div className="pane cracked" role="alert">
      <div className="piece upper">{top}</div>
      <div className="piece lower">{bottom}</div>
    </div>
  );
}

/** Press and hold to sign. Holding (not tapping) means a stray touch cannot sign. Space or Enter works too. */
export function HoldButton({ onHeld, label, disabled, holdMs = 1100 }: { onHeld: () => void; label: string; disabled?: boolean; holdMs?: number }) {
  const [held, setHeld] = useState(0);
  const raf = useRef(0), t0 = useRef(0), fired = useRef(false);
  const start = () => {
    if (disabled || fired.current) return;
    t0.current = performance.now();
    const step = () => {
      const k = Math.min(1, (performance.now() - t0.current) / holdMs);
      setHeld(k);
      if (k < 1) raf.current = requestAnimationFrame(step);
      else { fired.current = true; onHeld(); }
    };
    raf.current = requestAnimationFrame(step);
  };
  const stop = () => { cancelAnimationFrame(raf.current); if (!fired.current) setHeld(0); };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return (
    <button
      type="button"
      className="hold"
      disabled={disabled}
      aria-label={label}
      onPointerDown={(e) => { e.preventDefault(); start(); }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="fill" style={{ transform: `scaleX(${held})` }} />
      <span className="txt">{held > 0 && held < 1 ? "Keep holding" : label}</span>
    </button>
  );
}

/** Who has signed, as small circles: filled when their post-quantum signature is in. */
export function Signers({ total, signed, me, threshold }: { total: number; signed: number[]; me: number; threshold: number }) {
  return (
    <div className="signers" aria-label={`${signed.length} of ${threshold} needed signatures are in`}>
      {Array.from({ length: total }, (_, i) => (
        <i key={i} className={`${signed.includes(i) ? "in" : ""} ${i === me ? "me" : ""}`} title={i === me ? "You" : `Member ${i + 1}`}>{i === me ? "You" : i + 1}</i>
      ))}
      <span>{threshold} of {total}</span>
    </div>
  );
}
