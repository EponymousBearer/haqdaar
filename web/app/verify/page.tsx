"use client";
import { useMemo, useState } from "react";
import nacl from "tweetnacl";
import { get, post, witnessBase } from "@/lib/api";
import { WITNESS_PINS } from "@/lib/pins";
import Icon from "../_ui/icons";
import { Notice, PageHead } from "../_ui/parts";

/** Long chains draw only their newest links. All of them are still checked. */
const MAX_LINKS = 120;
const GENESIS = "0".repeat(64);
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}
function canonical(v: any): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}

type Heads = Record<string, { n: number; hash: string }>;
type Witness = { witness: string; signed_at: string; pinned: boolean; sigOk: boolean; state: "ok" | "rewritten" | "behind"; where?: string; heads: Heads };

/**
 * Two checks, both run in the visitor's browser, not on our server:
 * 1. Chains: in every branch, each event's hash follows from the one before it.
 * 2. Witness: what a second organisation signed earlier is still there, unchanged.
 *    Its key is pinned in this app (lib/pins.ts), never taken from the server.
 * Check 1 catches a careless edit. Check 2 catches an operator who rewrote a whole chain.
 * (crypto.subtle needs HTTPS or localhost.)
 */
export default function Verify() {
  const [rows, setRows] = useState<any[]>([]);
  const [heads, setHeads] = useState<Heads>({});
  const [broken, setBroken] = useState<{ chain: string; n: number } | null | undefined>(undefined);
  const [witnesses, setWitnesses] = useState<Witness[]>([]);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<any>(null);
  const [error, setError] = useState("");

  const run = async () => {
    setBusy(true); setError("");
    try { await recompute(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const recompute = async () => {
    const data = await get<any[]>("/ledger/export");
    const h: Heads = {};
    let bad: { chain: string; n: number } | null = null;
    for (const r of data) {
      const prev = h[r.chain_id]?.hash ?? GENESIS;
      const n = (h[r.chain_id]?.n ?? 0) + 1;
      if (Number(r.chain_seq) !== n || r.prev_hash !== prev || (await sha256(prev + r.body)) !== r.hash) { bad = { chain: r.chain_id, n: Number(r.chain_seq) }; break; }
      h[r.chain_id] = { n, hash: r.hash };
    }

    const sigs = await get<any[]>("/witness");
    const latest = new Map<string, any>();
    for (const s of sigs) if (!latest.has(s.witness)) latest.set(s.witness, s); // newest first
    const checked: Witness[] = [];
    for (const s of latest.values()) {
      const pin = WITNESS_PINS[s.witness];
      const rootOk = (await sha256(canonical(s.heads))) === s.root;
      const sigOk = !!pin && rootOk && nacl.sign.detached.verify(new TextEncoder().encode(`khidmat-root|${s.root}`), fromB64u(s.signature), fromB64u(pin));
      let state: Witness["state"] = "ok", where: string | undefined;
      for (const [chain, x] of Object.entries(s.heads as Heads)) {
        const row = data.find((r) => r.chain_id === chain && Number(r.chain_seq) === x.n);
        if (!row) { state = "behind"; where = `${chain} #${x.n}`; break; }
        if (row.hash !== x.hash) { state = "rewritten"; where = `${chain} #${x.n}`; break; }
      }
      checked.push({ witness: s.witness, signed_at: s.signed_at, pinned: !!pin, sigOk, state, where, heads: s.heads });
    }
    setRows(data); setHeads(h); setBroken(bad); setWitnesses(checked);
  };

  // In production a schedule (n8n) calls the witness every night. This button does the same call by hand.
  const askWitness = async () => {
    setBusy(true);
    setReply(await post("/run", {}, witnessBase()).catch((e) => ({ ok: false, reason: String(e.message) })));
    await run();
  };

  const chainIds = useMemo(() => [...new Set(rows.map((r) => r.chain_id as string))], [rows]);
  const signed = witnesses.filter((w) => w.pinned && w.sigOk && w.state === "ok");
  const latest = useMemo(() => rows.map((r) => ({ ...r, at: JSON.parse(r.body).at as string })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25), [rows]);

  return (
    <>
      <PageHead title="Verify ledger">Each branch has its own chain. A second organisation signs the root of all of them. Both are re-checked here, in your browser.</PageHead>
      <div className="actions">
        <button className="primary lg" onClick={run} disabled={busy}>{busy ? "Checking…" : "Download and verify"}</button>
        <button className="lg" onClick={askWitness} disabled={busy}>Ask the witness to sign now</button>
      </div>

      <div className="verdicts">
        {error ? <Notice tone="bad" title="The check did not finish">{error}. Check the connection and verify again.</Notice> : null}
        {reply ? (reply.ok
          ? <Notice tone="ok">Witness signed {reply.events} events across {reply.chains} chains.</Notice>
          : <Notice tone="bad" title="Witness refused to sign">{reply.reason}</Notice>) : null}
        {broken === null ? <Notice tone="ok" title="All chains intact">{rows.length} events in {Object.keys(heads).length} chains recomputed.</Notice> : null}
        {broken ? <Notice tone="bad" title={`Chain ${broken.chain} is broken at #${broken.n}`}>That record, or one before it, was changed after it was written.</Notice> : null}
        {broken !== undefined && witnesses.length === 0 ? <Notice tone="warn" title="No witness has signed yet">Until one does, the operator could rewrite a whole chain unnoticed.</Notice> : null}
        {witnesses.map((w) => {
          if (!w.pinned) return <Notice tone="bad" key={w.witness} title="Unknown witness ignored">A signature claims to be from “{w.witness}”, but this app has no pinned key for that name.</Notice>;
          if (!w.sigOk) return <Notice tone="bad" key={w.witness} title="Witness signature is not valid">The signature from {w.witness} does not verify against its pinned key.</Notice>;
          if (w.state === "rewritten") return <Notice tone="bad" key={w.witness} title="History was rewritten">{w.witness} signed different content for {w.where} than the ledger shows now.</Notice>;
          if (w.state === "behind") return <Notice tone="warn" key={w.witness} title={`The ledger is behind what ${w.witness} signed`}>{w.where} is missing. This is what an old backup looks like. Restore from the witness's copy.</Notice>;
          return <Notice tone="ok" key={w.witness} title={`Witnessed by ${w.witness}`}>Signed {new Date(w.signed_at).toLocaleString()}. Everything up to that point is unchanged.</Notice>;
        })}
      </div>

      {rows.length > 0 ? (
        <>
          <section className="panel" aria-labelledby="chains">
            <div className="chains-head">
              <h2 id="chains">Chains</h2>
              <ul className="legend">
                <li><i className="link" data-s="signed" />Signed by the witness</li>
                <li><i className="link" />Not signed yet</li>
                {broken || witnesses.some((w) => w.state === "rewritten") ? <li><i className="link" data-s="bad" />Changed</li> : null}
              </ul>
            </div>
            <div className="chains">
              {chainIds.map((c) => {
                const events = rows.filter((r) => r.chain_id === c);
                const upTo = Math.max(0, ...signed.map((w) => w.heads[c]?.n ?? 0));
                const badAt = new Set<number>();
                if (broken?.chain === c) badAt.add(broken.n);
                for (const w of witnesses) if (w.state === "rewritten" && w.where?.startsWith(`${c} #`)) badAt.add(Number(w.where.split("#")[1]));
                const shown = events.slice(-MAX_LINKS);
                return (
                  <div className="chain" key={c}>
                    <div className="chain-name"><strong>{c}</strong><span>{events.length} events</span></div>
                    <div className="links" role="img" aria-label={`${events.length} events, ${Math.min(upTo, events.length)} signed by the witness${badAt.size ? `, changed at ${[...badAt].join(", ")}` : ""}`}>
                      {events.length > shown.length ? <span className="links-more">{events.length - shown.length} earlier</span> : null}
                      {shown.map((r) => {
                        const n = Number(r.chain_seq);
                        return <i key={n} className="link" title={`#${n} ${r.type}`} data-s={badAt.has(n) ? "bad" : n <= upTo ? "signed" : undefined} />;
                      })}
                    </div>
                    <code>{heads[c] ? `${heads[c].hash.slice(0, 16)}…` : "not reached"}</code>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="panel" aria-labelledby="events">
            <h2 id="events">Latest events</h2>
            <p className="detail-note">The latest {latest.length} of {rows.length}. The record holds no personal data.</p>
            <ul className="events">
              {latest.map((r) => (
                <li key={r.chain_id + r.chain_seq} data-bad={(broken && broken.chain === r.chain_id && broken.n === Number(r.chain_seq)) || undefined}>
                  <details>
                    <summary><strong>{r.type}</strong><span>{r.chain_id} #{r.chain_seq}</span><time dateTime={r.at}>{new Date(r.at).toLocaleString()}</time><Icon name="next" size={16} /></summary>
                    <code>{r.body}</code>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </>
  );
}
