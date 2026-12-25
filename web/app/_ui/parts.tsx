import type { ReactNode } from "react";
import Icon, { IconName } from "./icons";

export function PageHead({ title, urdu, children }: { title: string; urdu?: string; children: ReactNode }) {
  return (
    <div className="page-head">
      <h1>{title}{urdu ? <span className="h-ur" lang="ur" dir="rtl">{urdu}</span> : null}</h1>
      <p className="lede">{children}</p>
    </div>
  );
}

const NOTICE_ICON: Record<string, IconName> = { ok: "check", warn: "alert", bad: "cross" };
export function Notice({ tone, title, children }: { tone: "ok" | "warn" | "bad"; title?: string; children?: ReactNode }) {
  return (
    <div className="notice" data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <Icon name={NOTICE_ICON[tone]} />
      <div>{title ? <strong>{title}</strong> : null}{children ? <div>{children}</div> : null}</div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children ? <div>{children}</div> : null}</div>;
}

export function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="skeleton" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <span key={i} />)}</div>;
}

export const KIND: Record<string, string> = { food: "Food", ration: "Ration", medical: "Medical" };

export function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
