import { Redis } from "ioredis";
import { pool } from "./db.js";

const STREAM = "khidmat.events";
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", { maxRetriesPerRequest: null });
const N8N = process.env.N8N_WEBHOOK_URL;

/**
 * Outbox relay. Ledger rows are committed with their data, then published here.
 * If Redis is down, rows wait with published=false and go out later, in order.
 * Delivery is at-least-once, so consumers must tolerate a repeat.
 */
async function tick() {
  const { rows } = await pool.query(
    "SELECT seq, ngo_id, type, subject_id, payload FROM ledger WHERE NOT published ORDER BY seq LIMIT 100",
  );
  for (const r of rows) {
    await redis.xadd(
      STREAM, "*",
      "seq", String(r.seq),
      "type", r.type,
      "ngo_id", r.ngo_id,
      "subject_id", r.subject_id ?? "",
      "payload", JSON.stringify(r.payload),
    );
    await pool.query("UPDATE ledger SET published = true WHERE seq = $1", [r.seq]);
    if (N8N) {
      // n8n is a listener only: notifications and integrations, no business rules.
      fetch(N8N, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: Number(r.seq), type: r.type, ngo_id: r.ngo_id, subject_id: r.subject_id, payload: r.payload }),
      }).catch(() => {});
    }
  }
}

export function startRelay() {
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await tick();
    } catch (e) {
      console.error("relay:", (e as Error).message);
    } finally {
      busy = false;
    }
  }, 300);
}
