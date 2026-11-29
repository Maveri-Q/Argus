// The Argus eye. In the myth, Argus had a hundred eyes, and Hera set them in the peacock's tail. This is one of
// those feather eyes (an ocellus). Each ring is one check the phone ran; the hundred barbs around it are the
// watchman's eyes. It shows real results only: rings light up after the checks have finished, never on a timer.
import { useEffect, useRef, useState } from "react";

export type Ring = "idle" | "pass" | "fail" | "wait";
export type EyeState = "scanning" | "ready" | "refused" | "waiting" | "quiet";

const RINGS = [
  { r: 86, w: 9, pass: "var(--bronze)" }, // outer: the proposal is the one you opened, for this treasury
  { r: 72, w: 10, pass: "var(--gold)" }, // Intent Lock
  { r: 57, w: 11, pass: "var(--turq)" }, // Cross-Check
  { r: 41, w: 12, pass: "var(--feather)" }, // the chain reads it the same way
];

const colour = (ring: Ring, pass: string) =>
  ring === "pass" ? pass : ring === "fail" ? "var(--carmine)" : ring === "wait" ? "var(--amber)" : "var(--quill)";

/** The hundred barbs. Drawn once. */
const BARBS = Array.from({ length: 100 }, (_, i) => {
  const a = (i / 100) * Math.PI * 2;
  const long = i % 5 === 0;
  const r1 = 98, r2 = long ? 116 : 108;
  return `M${(100 + r1 * Math.cos(a)).toFixed(2)} ${(100 + r1 * Math.sin(a)).toFixed(2)}L${(100 + r2 * Math.cos(a)).toFixed(2)} ${(100 + r2 * Math.sin(a)).toFixed(2)}`;
}).join("");

/** Reveal results one by one, after they are known. The checks have already run; this only paces the telling.
 * With reduced motion, everything shows at once. */
export function useReveal(count: number, key: string, ready: boolean): number {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!ready) { setShown(0); return; }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(count); return; }
    setShown(0);
    let i = 0;
    const id = setInterval(() => { i++; setShown(i); if (i >= count) clearInterval(id); }, 320);
    return () => clearInterval(id);
  }, [count, key, ready]);
  return shown;
}

export function Ocellus({ rings, state, shown = rings.length, size = 220, onHeld, holdLabel, holdMs = 1100 }: {
  rings: Ring[];
  state: EyeState;
  /** How many rings to show (from useReveal). */
  shown?: number;
  size?: number;
  /** When set, the eye is the sign button: press and hold it. */
  onHeld?: () => void;
  holdLabel?: string;
  holdMs?: number;
}) {
  const [held, setHeld] = useState(0); // 0..1 hold progress
  const raf = useRef(0), t0 = useRef(0), fired = useRef(false);

  const start = () => {
    if (!onHeld || fired.current) return;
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

  const C = 2 * Math.PI * 124;
  const slit = state === "refused";
  const svg = (
    <svg viewBox="-30 -30 260 260" width={size} height={size} aria-hidden="true" className={`ocellus ${state}`}>
      <path d={BARBS} className="barbs" />
      {RINGS.map((g, i) => {
        const ring = state === "scanning" ? "idle" : i < shown ? rings[i] ?? "idle" : "idle";
        return <circle key={i} cx="100" cy="100" r={g.r} fill="none" strokeWidth={g.w} stroke={colour(ring, g.pass)} className={`ring ring${i}`} />;
      })}
      {/* the pupil: round and deep when the phone is satisfied, a slit when it refuses */}
      <ellipse cx="100" cy="100" rx={slit ? 7 : 30} ry="30" className="pupil" />
      {!slit && state !== "scanning" && <circle cx="111" cy="89" r="6" className="catchlight" />}
      {onHeld && held > 0 && <circle cx="100" cy="100" r="124" fill="none" className="hold" strokeDasharray={`${(held * C).toFixed(1)} ${C.toFixed(1)}`} transform="rotate(-90 100 100)" />}
    </svg>
  );
  if (!onHeld) return <div className="eye-wrap">{svg}</div>;
  return (
    <button
      type="button"
      className="eye-wrap eye-button"
      aria-label={holdLabel ?? "Press and hold to sign"}
      onPointerDown={(e) => { e.preventDefault(); start(); }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } }}
      onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") stop(); }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {svg}
      <span className="hold-label">{held > 0 && held < 1 ? "Keep holding…" : holdLabel ?? "Press and hold the eye to sign"}</span>
    </button>
  );
}

/** A small, still eye for headers and the app icon. */
export function EyeMark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true" className="eyemark">
      <circle cx="20" cy="20" r="17" fill="none" stroke="var(--bronze)" strokeWidth="3" />
      <circle cx="20" cy="20" r="12.5" fill="none" stroke="var(--gold)" strokeWidth="3" />
      <circle cx="20" cy="20" r="8" fill="none" stroke="var(--turq)" strokeWidth="3" />
      <circle cx="20" cy="20" r="5" fill="var(--indigo)" />
    </svg>
  );
}
