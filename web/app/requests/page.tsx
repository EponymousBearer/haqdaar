"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { get, ngoId, ngoName, post } from "@/lib/api";
import { FORMAT_HINT, formatOk } from "@/lib/checks";
import Icon from "../_ui/icons";
import { ago, Empty, KIND, Notice, PageHead, Skeleton } from "../_ui/parts";
import { useShell } from "../_ui/Shell";

const TONE: Record<string, string> = { needs_confirm: "warn", needs_review: "warn", approved: "ok", merged: "ok" };
const LABEL: Record<string, string> = {
  received: "Reading form", needs_confirm: "Needs your check", confirmed: "Checking duplicates",
  needs_review: "Possible duplicate", approved: "Approved", merged: "Merged with existing family",
};
const FIELDS: [string, string][] = [
  ["name", "Name"], ["name_roman", "Name in Roman letters"], ["father_name", "Father / husband name"], ["phone", "Phone"],
  ["address", "Address"], ["area", "Area"], ["family_size", "Family size"],
];
const TABS = [
  { id: "check", label: "To check", has: (s: string) => s === "needs_confirm" },
  { id: "moving", label: "In progress", has: (s: string) => ["received", "confirmed", "needs_review"].includes(s) },
  { id: "done", label: "Done", has: (s: string) => ["approved", "merged"].includes(s) },
  { id: "all", label: "All", has: () => true },
] as const;
type Tab = (typeof TABS)[number]["id"];

function Confirm({ r, done }: { r: any; done: () => Promise<void> }) {
  const conf = r.confidence ?? {};
  const [fields, setFields] = useState<any>({ ...(r.fields ?? {}), cnic: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // An empty CNIC box keeps the one that was read, so for that the server's answer counts.
  const badFormat = (k: string) => (k === "cnic" && !fields.cnic ? (r.failed_checks ?? []).includes("cnic") : !formatOk(k, fields[k]));
  const low = (k: string) => badFormat(k) || (conf[k] != null && Number(conf[k]) < 0.8);
  const hint = (k: string) => (badFormat(k) ? `Check this: ${FORMAT_HINT[k]}` : low(k) ? "Hard to read. Compare with the paper." : "");
  const flagged = [...FIELDS.map(([k]) => k), "cnic"].filter(low).length;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await post(`/requests/${r.id}/confirm`, { fields }); setError(""); await done(); }
    catch (x: any) { setError(x.message); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={save}>
      {r.extraction?.reason === "blank_photo"
        ? <Notice tone="warn">This photo looks blank or unreadable. Retake it, or type the form.</Notice>
        : <p className="detail-note">Check every field against the paper form. {flagged ? `${flagged} ${flagged === 1 ? "field is" : "fields are"} highlighted because the format looks wrong or the writing was hard to read.` : "No field failed a format check."}</p>}
      <div className="fields">
        {FIELDS.map(([k, label]) => (
          <div className="field" data-wide={k === "address" || undefined} key={k}>
            <label htmlFor={`c-${k}`}>{label}</label>
            <input id={`c-${k}`} dir="auto" autoComplete="off" className={low(k) ? "low" : undefined} aria-describedby={low(k) ? `c-${k}-h` : undefined}
              value={fields[k] ?? ""} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
            {low(k) ? <span className="hint" id={`c-${k}-h`}>{hint(k)}</span> : null}
          </div>
        ))}
        <div className="field">
          {/* The CNIC is never stored or shown, so it is re-typed from the paper when unclear. */}
          <label htmlFor="c-cnic">CNIC</label>
          <input id="c-cnic" className={low("cnic") ? "low" : undefined} inputMode="numeric" autoComplete="off" aria-describedby="c-cnic-h"
            placeholder={r.fields?.cnic_last4 ? `Read as …${r.fields.cnic_last4}` : ""} value={fields.cnic} onChange={(e) => setFields({ ...fields, cnic: e.target.value })} />
          <span className={low("cnic") ? "hint" : "help"} id="c-cnic-h">{low("cnic") ? "Re-enter from the form: 13 digits" : "Leave empty to keep"}</span>
        </div>
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="actions"><button className="primary" disabled={busy}>{busy ? "Confirming…" : "Confirm"}</button></div>
    </form>
  );
}

/** A mistake found later is corrected on top of the record; the old value and the reason are kept privately. */
function Correct({ r, done }: { r: any; done: () => Promise<void> }) {
  const { toast } = useShell();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<any>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (!open) return <button onClick={() => setOpen(true)}><Icon name="pen" size={18} />Correct a mistake</button>;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await post(`/requests/${r.id}/correct`, { fields, reason });
      setOpen(false); setFields({}); setReason(""); setError("");
      toast("Correction saved. The old value is kept.");
      await done();
    } catch (x: any) { setError(x.message); }
    finally { setBusy(false); }
  };
  return (
    <form className="correct" onSubmit={save}>
      <h3>Correct a mistake</h3>
      <p className="detail-note">Fill in only what is wrong. The old value and your reason are kept.</p>
      <div className="fields">
        {FIELDS.map(([k, label]) => (
          <div className="field" data-wide={k === "address" || undefined} key={k}>
            <label htmlFor={`e-${k}`}>{label}</label>
            <input id={`e-${k}`} dir="auto" autoComplete="off" placeholder={String(r.fields?.[k] ?? "")} value={fields[k] ?? ""} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
          </div>
        ))}
        <div className="field" data-wide>
          <label htmlFor="e-reason">Reason (required)</label>
          <input id="e-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <div className="actions">
        <button className="primary" disabled={busy || !reason || !Object.values(fields).some((v) => v)}>Save correction</button>
        <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function Pass({ code }: { code: string }) {
  const { toast } = useShell();
  const copy = async () => {
    // The clipboard needs HTTPS or localhost. The text below stays selectable either way.
    try { await navigator.clipboard.writeText(code); toast("Pass text copied."); }
    catch { toast("Copying is blocked in this browser. Select the pass text instead.", "warn"); }
  };
  return (
    <div className="slip-wrap pass-wrap">
      <div className="slip pass">
        <div className="slip-stub">
          <span className="pass-title">Haqdaar Pass <span lang="ur" className="ur">حقدار پاس</span></span>
          <span className="pass-issuer">{ngoName()}</span>
        </div>
        <div className="slip-body">
          <QRCodeSVG value={code} size={232} level="L" bgColor="#ffffff" fgColor="#0c2b25" title="Haqdaar Pass QR code" />
          <p>Signed pass. It holds no name, CNIC or phone. Print it or show it on a phone.</p>
        </div>
      </div>
      <div className="actions no-print">
        <button className="primary" onClick={() => window.print()}><Icon name="print" size={18} />Print pass</button>
        <button onClick={copy}><Icon name="copy" size={18} />Copy pass text</button>
      </div>
      <code className="pass-code no-print">{code}</code>
    </div>
  );
}

function Detail({ r, code, issue, reload, confirmed }: { r: any; code?: string; issue: () => Promise<void>; reload: () => Promise<void>; confirmed: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const f = r.fields ?? {};
  const settled = ["approved", "merged"].includes(r.status);
  return (
    <>
      <div className="detail-head">
        <div>
          <h2 dir="auto">{f.name || (r.status === "received" ? "Reading the form…" : "No name read")}</h2>
          <p>{KIND[r.kind] ?? r.kind} request from a {r.source === "photo" ? "form photo" : "typed form"}, {ago(r.created_at)}</p>
        </div>
        <span className="status" data-tone={TONE[r.status]}>{LABEL[r.status] ?? r.status}</span>
      </div>

      {r.status === "needs_confirm" ? <Confirm r={r} done={confirmed} /> : (
        <dl className="facts">
          {FIELDS.filter(([k]) => k !== "name" && f[k]).map(([k, label]) => <div key={k}><dt>{label}</dt><dd dir="auto">{f[k]}</dd></div>)}
          {f.cnic_last4 ? <div><dt>CNIC</dt><dd>…{f.cnic_last4}</dd></div> : null}
        </dl>
      )}
      {r.status === "needs_review" ? <div className="actions"><Link className="btn primary" href="/review">Decide in Review</Link></div> : null}
      {code ? <Pass code={code} /> : null}
      {settled ? (
        <div className="actions no-print">
          {r.household_id && !code ? (
            <button className="primary" disabled={busy} onClick={async () => { setBusy(true); await issue(); setBusy(false); }}>
              <Icon name="scan" size={18} />Issue Haqdaar Pass
            </button>
          ) : null}
          <Correct r={r} done={reload} />
        </div>
      ) : null}
    </>
  );
}

export default function Requests() {
  const { toast, refresh } = useShell();
  const [rows, setRows] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pass, setPass] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Tab | null>(null);
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState<string | null>(null);

  const load = useCallback(() => get(`/requests?ngo_id=${ngoId()}`).then((x) => { setRows(x); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);

  const all = rows ?? [];
  const tab: Tab = picked ?? (all.some((r) => r.status === "needs_confirm") ? "check" : "all");
  const visible = useMemo(() => {
    const has = TABS.find((t) => t.id === tab)!.has;
    const q = query.trim().toLowerCase();
    return all.filter((r) => has(r.status) && (!q || [r.fields?.name, r.fields?.name_roman, r.fields?.area, r.fields?.phone].some((v) => String(v ?? "").toLowerCase().includes(q))));
  }, [rows, tab, query]);
  const current = all.find((r) => r.id === sel);

  // On a wide screen the first slip opens by itself. It is then pinned by id, so a new
  // request arriving on top never swaps the form someone is typing in.
  const first = visible[0]?.id;
  useEffect(() => {
    if (!sel && first && window.matchMedia("(min-width: 1080px)").matches) setSel(first);
  }, [sel, first]);

  const issue = async (r: any) => {
    try { const p = await post(`/households/${r.household_id}/pass`, {}); setPass((x) => ({ ...x, [r.id]: p.pass })); refresh(); }
    catch (e: any) { toast(`The pass was not issued: ${e.message}`, "bad"); }
  };

  return (
    <div className="split" data-open={!!current || undefined}>
      <div className="split-list no-print">
        <PageHead title="Requests">Each request moves by itself: read, check, match, decide.</PageHead>
        {failed && rows ? <Notice tone="warn">No connection. This list may be out of date.</Notice> : null}
        <div className="filters">
          <div className="segments" role="group" aria-label="Show requests">
            {TABS.map((t) => (
              <button key={t.id} aria-pressed={tab === t.id} onClick={() => { setPicked(t.id); setSel(null); }}>
                {t.label}<span className="n">{all.filter((r) => t.has(r.status)).length}</span>
              </button>
            ))}
          </div>
          <div className="search">
            <Icon name="search" size={18} />
            <input type="search" aria-label="Search by name, area or phone" placeholder="Name, area or phone" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        {!rows ? (failed ? <Empty title="Could not load requests">Check the connection. This page keeps trying.</Empty> : <Skeleton rows={6} />)
          : all.length === 0 ? <Empty title="No requests yet"><Link className="btn primary" href="/intake">Add one from Intake</Link></Empty>
          : visible.length === 0 ? <Empty title={query ? "No match" : "Nothing here right now"}>{query ? "Try part of the name, or another tab." : null}</Empty>
          : (
            <ul className="rows">
              {visible.map((r) => (
                <li key={r.id}>
                  <button className="row-btn" aria-current={sel === r.id || undefined} onClick={() => { setSel(r.id); if (!window.matchMedia("(min-width: 1080px)").matches) window.scrollTo({ top: 0 }); }}>
                    <span className="row-main">
                      <strong dir="auto">{r.fields?.name || (r.status === "received" ? "Reading the form…" : "No name read")}</strong>
                      <span className="row-sub"><bdi>{r.fields?.area || KIND[r.kind]}</bdi><span>{ago(r.created_at)}</span></span>
                    </span>
                    <span className="status" data-tone={TONE[r.status]}>{LABEL[r.status] ?? r.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </div>

      <section className="split-detail" aria-label="Request">
        {current ? (
          <div className="panel" key={current.id}>
            <button className="back no-print" onClick={() => setSel(null)}><Icon name="back" size={18} />All requests</button>
            <Detail r={current} code={pass[current.id]} issue={() => issue(current)} reload={load}
              confirmed={async () => { toast("Confirmed. Now checking for duplicates."); await load(); refresh(); setSel(null); }} />
          </div>
        ) : <Empty title="Pick a request">Its details open here.</Empty>}
      </section>
    </div>
  );
}
