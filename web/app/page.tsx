"use client";
import Link from "next/link";
import Icon from "./_ui/icons";
import { useShell } from "./_ui/Shell";

const STEPS = [
  { href: "/intake", title: "Intake", text: "Photo of a paper form, or type it. Saved on the phone first, so it works without signal." },
  { href: "/requests", title: "Requests", text: "Check the fields the reader was unsure about, then issue the family's pass." },
  { href: "/review", title: "Review", text: "Possible duplicates, with the reasons. A person decides; the system never rejects anyone." },
  { href: "/scan", title: "Scan pass", text: "Verify a family's pass with no network, then record the delivery." },
  { href: "/dashboard", title: "Dashboard", text: "Tomorrow's meals per kitchen, yesterday's leftovers, today's numbers." },
  { href: "/verify", title: "Verify ledger", text: "Recompute the whole record in your own browser. If anyone edited history, it shows." },
];

export default function Home() {
  const { waiting, work } = useShell();
  // What is true at each step right now. Marigold only where a person is needed.
  const live: Record<string, { text: string; due?: boolean } | null> = {
    "/intake": waiting ? { text: `${waiting} waiting to sync`, due: true } : null,
    "/requests": work ? { text: work.check ? `${work.check} to check` : "All checked", due: work.check > 0 } : null,
    "/review": work ? { text: work.review ? `${work.review} to decide` : "Nothing to decide", due: work.review > 0 } : null,
    "/scan": work ? { text: `${work.deliveries} delivered today` } : null,
    "/dashboard": null,
    "/verify": work ? { text: `${work.events} events on record` } : null,
  };
  return (
    <div className="home">
      <section className="home-lead">
        <h1>Every act of aid leaves a receipt</h1>
        <p className="lede">Haqdaar follows a family's request from the paper form to the meal. Each step is written down once, and nobody can quietly change it later.</p>
        <div className="actions">
          <Link className="btn primary lg" href="/intake"><Icon name="intake" />New request</Link>
          <Link className="btn lg" href="/scan"><Icon name="scan" />Scan a pass</Link>
        </div>
      </section>

      <div className="slip-wrap">
        <ol className="receipt" aria-label="The path of a request">
          {STEPS.map((s, i) => (
            <li key={s.href}>
              <Link href={s.href}>
                <span className="receipt-n">{i + 1}</span>
                <span className="receipt-body"><strong>{s.title}</strong><span>{s.text}</span></span>
                <span className="receipt-live" data-due={live[s.href]?.due || undefined}>{live[s.href]?.text}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
