"use client";
import { useCallback, useEffect, useState } from "react";
import { get, ngoId, post } from "@/lib/api";
import { ago, Empty, KIND, Notice, PageHead, Skeleton } from "../_ui/parts";
import { useShell } from "../_ui/Shell";

const pct = (score: any) => Math.round(Number(score) * 100);

function Candidate({ c, r, busy, decide }: { c: any; r: any; busy: boolean; decide: (d: string, h?: string) => void }) {
  const f = r.fields ?? {};
  return (
    <div className="match">
      <div className="match-head">
        <div>
          <h3>{c.cross_ngo ? "Registered with another organisation" : <><bdi>{c.head_name}</bdi>{c.name_roman && c.name_roman !== c.head_name ? <> <bdi>({c.name_roman})</bdi></> : null}</>}</h3>
          <p>{c.cross_ngo ? "We matched a keyed token only. Their record is not visible to us." : "Already in your records"}</p>
        </div>
        <div className="match-score"><strong>{pct(c.score)}%</strong><span>match</span></div>
      </div>
      {!c.cross_ngo ? (
        <table className="compare">
          <thead><tr><th scope="col"><span className="sr">Field</span></th><th scope="col">New request</th><th scope="col">On record</th></tr></thead>
          <tbody>
            {[
              ["Name", f.name, c.head_name],
              ["Address", [f.address, f.area].filter(Boolean).join(", "), c.address],
              ["Family size", f.family_size, c.family_size],
            ].map(([k, a, b]) => <tr key={k}><th scope="row">{k}</th><td><bdi>{a || "—"}</bdi></td><td><bdi>{b || "—"}</bdi></td></tr>)}
          </tbody>
        </table>
      ) : null}
      <ul className="reasons" aria-label="Why it was flagged">
        {c.reasons.map((x: any, i: number) => <li key={i}>{x.detail}</li>)}
      </ul>
      <button className="primary" disabled={busy} onClick={() => decide("merge", c.household_id ?? undefined)}>
        {c.cross_ngo ? "Already served elsewhere" : "Same family: merge"}
      </button>
    </div>
  );
}

export default function Review() {
  const { toast, refresh } = useShell();
  const [queue, setQueue] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => get(`/review-queue?ngo_id=${ngoId()}`).then((q) => { setQueue(q); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);

  const decide = async (id: string, decision: string, household_id?: string) => {
    setBusy(id);
    try {
      await post(`/requests/${id}/review`, { decision, household_id });
      toast(decision === "merge" ? "Decision saved: duplicate." : "Decision saved: new family.");
      await load(); refresh();
    } catch (e: any) { toast(`The decision was not saved: ${e.message}`, "bad"); }
    finally { setBusy(null); }
  };

  return (
    <div className="narrow">
      <PageHead title="Review possible duplicates">The system flags and explains. You decide. Nobody is rejected automatically.</PageHead>
      {failed && queue ? <Notice tone="warn">No connection. This list may be out of date.</Notice> : null}
      {!queue ? (failed ? <Empty title="Could not load the review list">Check the connection. This page keeps trying.</Empty> : <Skeleton rows={3} />)
        : queue.length === 0 ? <Empty title="Nothing to review">When a new request looks like a family you already know, it waits here for your decision.</Empty>
        : queue.map((r) => (
          <article className="panel case" key={r.id}>
            <header className="detail-head">
              <div>
                <h2 dir="auto">{r.fields?.name || "No name"}</h2>
                <p>
                  {r.fields?.father_name ? <>s/d/w of <bdi>{r.fields.father_name}</bdi>, </> : null}
                  family of {r.fields?.family_size ?? "?"}, asking for {(KIND[r.kind] ?? r.kind).toLowerCase()}, {ago(r.created_at)}
                </p>
              </div>
            </header>
            {r.candidates.map((c: any) => <Candidate key={c.id} c={c} r={r} busy={busy === r.id} decide={(d, h) => decide(r.id, d, h)} />)}
            <button disabled={busy === r.id} onClick={() => decide(r.id, "not_duplicate")}>Not a duplicate: new family</button>
          </article>
        ))}
    </div>
  );
}
