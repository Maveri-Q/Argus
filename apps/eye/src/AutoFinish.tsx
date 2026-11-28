// Round 2 without coming back. When the app is open, it looks for proposals of this treasury where this member
// already gave round 1 and is in the round-2 set, and gives the final signature, after the same full review and the
// final-body check approveRound2 always does. Then, if every signature is in, it sends the transaction (anyone may).
// A proposal no longer stalls because a signer did not return to the link.
import { useEffect, useState } from "react";
import { ChainSocket, RelayClient, reviewProposal, approveRound2, type MemberKeys } from "@argus/core";
import { CHAIN_ID, EXPLORER, type Settings } from "./settings.ts";

export function AutoFinish({ me, settings }: { me: MemberKeys; settings: Settings }) {
  const [lines, setLines] = useState<{ ok: boolean; text: string; hash?: string }[]>([]);
  const [relayDown, setRelayDown] = useState(false);

  useEffect(() => {
    let stop = false;
    const relay = new RelayClient(settings.relay);
    const chain = new ChainSocket(settings.node);
    (async () => {
      let list: any[];
      try {
        list = await relay.list(settings.treasury);
      } catch {
        if (!stop) setRelayDown(true);
        return;
      }
      for (const p of list.filter((x) => !x.broadcast && x.pq >= 1).slice(0, 5)) {
        if (stop) return;
        try {
          const r = await reviewProposal({ id: p.id, relay, chain, chainId: CHAIN_ID, me });
          if (!r.ok || !r.alreadySignedRound1 || !r.inRound2Set) continue;
          const before = r.record.classical[String(r.slot)];
          const res = await approveRound2(r, me, relay, chain);
          if (!res.done) continue; // round 1 not complete yet
          let hash = res.hash;
          if (!r.sealed) {
            const now = await relay.get(p.id);
            if (now.txBytes) hash = (now.broadcast ?? (await relay.broadcast(p.id))).hash;
          }
          if (!before || hash) setLines((l) => [...l, { ok: true, text: `${r.intent?.sentence ?? p.title ?? "Proposal"}: ${hash ? "all signatures in, sent to the chain" : "your final signature is in"}.`, hash }]);
        } catch (e: any) {
          setLines((l) => [...l, { ok: false, text: `${p.title ?? p.id.slice(0, 12)}: ${e.message}` }]);
        }
      }
    })().finally(() => chain.close());
    return () => { stop = true; };
  }, [settings.treasury, settings.relay]);

  return (
    <>
      {relayDown && (
        <p className="warn small">The relay is not answering, so open proposals cannot be fetched right now. Payments already on chain are safe.
          Any member can run a relay with one command (<span className="mono">pnpm --filter @argus/relay dev</span>) and point Settings at it.</p>
      )}
      {lines.map((l, i) => (
        <p key={i} className={`${l.ok ? "good" : "bad"} small`}>{l.text} {l.hash && <a href={`${EXPLORER}/tx/${l.hash}`} target="_blank" rel="noreferrer">View</a>}</p>
      ))}
    </>
  );
}
