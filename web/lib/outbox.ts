import Dexie, { Table } from "dexie";
import { apiBase } from "./api";

/**
 * Offline-first writes. Every submission is saved on the phone first, then sent.
 * The client_id travels with it, so the server keeps one record no matter how
 * many times a bad connection makes us retry.
 */
export interface Pending {
  client_id: string;
  path: string;
  body: any;
  created: number;
  label: string;
}

class KhidmatDB extends Dexie {
  outbox!: Table<Pending, string>;
  constructor() {
    super("khidmat");
    this.version(1).stores({ outbox: "client_id, created" });
  }
}

let _db: KhidmatDB | null = null;
const db = () => (_db ??= new KhidmatDB());

/** crypto.randomUUID needs HTTPS; this also works on http://192.168.x.x during a demo. */
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function enqueue(path: string, body: any, label: string): Promise<string> {
  const client_id = uuid();
  await db().outbox.put({ client_id, path, body: { ...body, client_id }, created: Date.now(), label });
  flush();
  return client_id;
}

export const pendingCount = () => db().outbox.count();

/** Tells the screen what the server said about a saved item, which may be minutes after it was saved. */
export type Sent = { item: Pending; ok: boolean; data: any };
const listeners = new Set<(s: Sent) => void>();
export function onSent(fn: (s: Sent) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

let flushing = false;
/** Send everything waiting, oldest first. Stops at the first network failure and keeps the rest. */
export async function flush(): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of await db().outbox.orderBy("created").toArray()) {
      try {
        const r = await fetch(apiBase() + item.path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(item.body),
        });
        if (r.ok || (r.status >= 400 && r.status < 500)) {
          await db().outbox.delete(item.client_id); // accepted, or rejected for good: do not retry forever
          sent++;
          const data = await r.json().catch(() => null);
          listeners.forEach((fn) => fn({ item, ok: r.ok, data }));
        } else break;
      } catch {
        break; // offline: try again later
      }
    }
  } finally {
    flushing = false;
  }
  return sent;
}
