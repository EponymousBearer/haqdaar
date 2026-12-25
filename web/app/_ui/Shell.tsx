"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { get, ngoId } from "@/lib/api";
import { flush, onSent, pendingCount } from "@/lib/outbox";
import NgoSwitcher from "../NgoSwitcher";
import Icon, { IconName } from "./icons";

type Tone = "ok" | "warn" | "bad";
type Toast = { id: number; tone: Tone; text: string };
type Work = { check: number; review: number; approved: number; deliveries: number; events: number };
type ShellState = {
  online: boolean;
  /** Submissions saved on this device and not yet accepted by the server. */
  waiting: number;
  /** Counts for the current organisation. Null until the server has answered once. */
  work: Work | null;
  refresh: () => Promise<void>;
  toast: (text: string, tone?: Tone) => void;
};

const Ctx = createContext<ShellState | null>(null);
export const useShell = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useShell must be used inside <Shell>");
  return v;
};

const NAV: { href: string; label: string; icon: IconName; count?: "check" | "review" }[] = [
  { href: "/intake", label: "Intake", icon: "intake" },
  { href: "/requests", label: "Requests", icon: "requests", count: "check" },
  { href: "/review", label: "Review", icon: "review", count: "review" },
  { href: "/scan", label: "Scan pass", icon: "scan" },
  { href: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/verify", label: "Verify ledger", icon: "verify" },
];

function NavLink({ item, work, path }: { item: (typeof NAV)[number]; work: Work | null; path: string }) {
  const n = item.count && work ? work[item.count] : 0;
  return (
    <Link href={item.href} className="nav-link" aria-current={path.startsWith(item.href) ? "page" : undefined}>
      <Icon name={item.icon} />
      <span>{item.label}</span>
      {n > 0 ? <span className="count">{n}<span className="sr"> waiting for you</span></span> : null}
    </Link>
  );
}

export function SyncState() {
  const { online, waiting } = useShell();
  const tone = !online ? "bad" : waiting ? "warn" : "ok";
  return (
    <div className="sync" data-tone={tone} role="status">
      <span className="sync-dot" />
      {online ? "Online" : "Offline"}
      <span className="sync-wait">{waiting} waiting to sync</span>
    </div>
  );
}

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [online, setOnline] = useState(true);
  const [waiting, setWaiting] = useState(0);
  const [work, setWork] = useState<Work | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const more = useRef<HTMLDetailsElement>(null);

  const toast = useCallback((text: string, tone: Tone = "ok") => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-2), { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "ok" ? 5000 : 10000);
  }, []);

  const refresh = useCallback(async () => {
    setWaiting(await pendingCount());
    try {
      const d = await get(`/dashboard?ngo_id=${ngoId()}`);
      const n = (s: string) => d.statuses.find((x: any) => x.status === s)?.n ?? 0;
      setWork({ check: n("needs_confirm"), review: n("needs_review"), approved: n("approved"), deliveries: d.deliveries_today, events: d.ledger_events });
    } catch { /* offline: keep the last counts */ }
  }, []);

  // One sync loop for the whole app, so saved work goes out from every page.
  useEffect(() => {
    const sync = async () => {
      setOnline(navigator.onLine);
      await flush();
      setWaiting(await pendingCount());
    };
    const offSent = onSent(({ item, ok, data }) => {
      if (!ok) toast(`${item.label} was not accepted: ${data?.error ?? "the server refused it"}`, "bad");
      else if (data?.earlier_today > 0) toast("This family already received food today. The delivery is recorded with that note.", "warn");
      else toast(`${item.label} sent.`);
      refresh();
    });
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();
    refresh();
    const a = setInterval(sync, 4000);
    const b = setInterval(refresh, 8000);
    return () => { offSent(); window.removeEventListener("online", sync); window.removeEventListener("offline", sync); clearInterval(a); clearInterval(b); };
  }, [refresh, toast]);

  useEffect(() => { more.current?.removeAttribute("open"); }, [path]);

  const value = useMemo(() => ({ online, waiting, work, refresh, toast }), [online, waiting, work, refresh, toast]);
  const [dash, verify] = [NAV[4], NAV[5]];

  return (
    <Ctx.Provider value={value}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="rail">
        <Link href="/" className="brand" aria-label="Haqdaar, home">
          <span className="brand-ur" lang="ur" dir="rtl">حقدار</span>
          <span className="brand-en">Haqdaar</span>
        </Link>
        <nav className="rail-nav" aria-label="Main">
          {NAV.map((i) => <NavLink key={i.href} item={i} work={work} path={path} />)}
        </nav>
        <div className="rail-foot">
          <SyncState />
          <NgoSwitcher />
        </div>
      </header>

      <main id="main" tabIndex={-1}>{children}</main>

      <nav className="tabs" aria-label="Main, mobile">
        {NAV.slice(0, 4).map((i) => <NavLink key={i.href} item={i} work={work} path={path} />)}
        <details ref={more} className="more" onKeyDown={(e) => { if (e.key === "Escape") more.current?.removeAttribute("open"); }}>
          <summary className="nav-link" data-current={path === dash.href || path === verify.href || undefined}>
            <Icon name="more" /><span>More</span>
          </summary>
          <div className="more-menu">
            <NavLink item={dash} work={work} path={path} />
            <NavLink item={verify} work={work} path={path} />
          </div>
        </details>
      </nav>

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" data-tone={t.tone} key={t.id}>
            <Icon name={t.tone === "ok" ? "check" : "alert"} size={18} />
            <span>{t.text}</span>
            <button className="icon-btn" aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><Icon name="cross" size={16} /></button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
