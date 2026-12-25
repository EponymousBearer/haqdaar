"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { get, ngoId, post } from "@/lib/api";
import { Empty, Notice, PageHead, Skeleton } from "../_ui/parts";
import { useShell } from "../_ui/Shell";

const num = (n: any) => (n == null ? null : Number(n).toLocaleString());

export default function Dashboard() {
  const { toast } = useShell();
  const [d, setD] = useState<any>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState({ location_id: 1, cooked: "", served: "" });
  const load = useCallback(() => get(`/dashboard?ngo_id=${ngoId()}`).then((x) => {
    setD(x); setFailed(false);
    setLog((l) => (x.locations.some((k: any) => k.id === l.location_id) ? l : { ...l, location_id: x.locations[0]?.id ?? 1 }));
  }).catch(() => setFailed(true)), []);
  useEffect(() => { load(); const t = setInterval(load, 4000); return () => clearInterval(t); }, [load]);

  const head = <PageHead title="Dashboard">Tomorrow's meals, yesterday's leftovers, and where requests stand.</PageHead>;
  if (!d) return <>{head}{failed ? <Empty title="Could not load the dashboard">Check the connection. This page keeps trying.</Empty> : <Skeleton rows={5} />}</>;

  const count = (s: string) => d.statuses.find((x: any) => x.status === s)?.n ?? 0;
  const ready = d.locations.filter((l: any) => l.forecast_tomorrow != null);
  const total = ready.reduce((a: number, l: any) => a + l.forecast_tomorrow, 0);
  const max = Math.max(1, ...d.locations.flatMap((l: any) => [l.forecast_tomorrow ?? 0, l.served_yesterday ?? 0]));
  const toCheck = count("needs_confirm"), toReview = count("needs_review");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await post("/meal-logs", { location_id: log.location_id, cooked: Number(log.cooked), served: Number(log.served) });
      setLog({ ...log, cooked: "", served: "" });
      toast("Meals saved. The forecast is updating.");
      setTimeout(load, 1500);
    } catch (x: any) { toast(`Meals were not saved: ${x.message}`, "bad"); }
    finally { setBusy(false); }
  };

  return (
    <>
      {head}
      {failed ? <Notice tone="warn">No connection. These numbers may be out of date.</Notice> : null}
      <div className="dash">
        <section className="panel" aria-labelledby="meals">
          <div className="meals-head">
            <h2 id="meals">Meals needed tomorrow</h2>
            <strong className="figure">{ready.length ? total.toLocaleString() : "Not ready"}</strong>
          </div>
          <div className="kitchens">
            {d.locations.map((l: any) => (
              <div className="kitchen" key={l.id}>
                <h3>{l.name}</h3>
                <strong className="kitchen-n">{num(l.forecast_tomorrow) ?? "Not ready"}</strong>
                <div className="bar" aria-hidden="true">
                  <span style={{ width: `${((l.forecast_tomorrow ?? 0) / max) * 100}%` }} />
                  {l.served_yesterday != null ? <i style={{ left: `${(l.served_yesterday / max) * 100}%` }} /> : null}
                </div>
                <dl className="kitchen-facts">
                  <div><dt>Served yesterday</dt><dd>{num(l.served_yesterday) ?? "no log"}</dd></div>
                  <div><dt>Left over</dt><dd>{num(l.leftover_yesterday) ?? "no log"}</dd></div>
                </dl>
                {l.explanation ? <p>{l.explanation}</p> : null}
              </div>
            ))}
          </div>
          {d.locations.length ? <p className="bar-key"><span><i className="key-bar" />Tomorrow</span><span><i className="key-tick" />Served yesterday</span></p> : <Empty title="No kitchens yet" />}
        </section>

        <div className="dash-side">
          <section className="panel" aria-labelledby="now">
            <h2 id="now">Today</h2>
            <ul className="tally">
              <li><Link href="/requests"><span>Forms to check</span><strong data-due={toCheck > 0 || undefined}>{toCheck}</strong></Link></li>
              <li><Link href="/review"><span>Waiting for review</span><strong data-due={toReview > 0 || undefined}>{toReview}</strong></Link></li>
              <li><Link href="/scan"><span>Deliveries today</span><strong>{num(d.deliveries_today)}</strong></Link></li>
              <li><Link href="/verify"><span>Ledger events</span><strong>{num(d.ledger_events)}</strong></Link></li>
            </ul>
          </section>
          <form className="panel" onSubmit={save} aria-labelledby="log">
            <h2 id="log">Log today's meals</h2>
            <div className="fields">
              <div className="field" data-wide>
                <label htmlFor="log-loc">Location</label>
                <select id="log-loc" value={log.location_id} onChange={(e) => setLog({ ...log, location_id: Number(e.target.value) })}>
                  {d.locations.map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="field"><label htmlFor="cooked">Cooked</label><input id="cooked" inputMode="numeric" autoComplete="off" value={log.cooked} onChange={(e) => setLog({ ...log, cooked: e.target.value.replace(/\D/g, "") })} /></div>
              <div className="field"><label htmlFor="served">Served</label><input id="served" inputMode="numeric" autoComplete="off" value={log.served} onChange={(e) => setLog({ ...log, served: e.target.value.replace(/\D/g, "") })} /></div>
            </div>
            <div className="actions"><button className="primary" disabled={busy || !log.cooked || !log.served}>Save and update forecast</button></div>
          </form>
        </div>
      </div>
    </>
  );
}
