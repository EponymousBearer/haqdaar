import { createHash } from "node:crypto";
import type pg from "pg";

export const GENESIS = "0".repeat(64);

/** JSON with sorted keys, so the same event always produces the same string. */
export function canonical(v: any): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  return (
    "{" +
    Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + canonical(v[k]))
      .join(",") +
    "}"
  );
}

export function hashOf(prev: string, body: string): string {
  return createHash("sha256").update(prev + body).digest("hex");
}

/** One chain per branch, so Lahore never waits for Karachi. Events with no branch go to "hq". */
export const chainOf = (locationId?: number | string | null) => (locationId ? `branch-${locationId}` : "hq");

export interface LedgerEvent {
  chain_id?: string;
  ngo_id: string;
  type: string;
  subject_id?: string | null;
  payload: Record<string, any>; // NO personal data here: the ledger is exported
  client_id?: string | null;
}

/**
 * Append one event to its branch's hash chain. Call inside tx() together with the
 * table writes it describes. The lock is per chain: writes to one branch are
 * strictly serial, writes to different branches run in parallel.
 */
export async function append(c: pg.PoolClient, e: LedgerEvent) {
  const chain = e.chain_id ?? "hq";
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [chain]);
  const last = await c.query("SELECT hash, chain_seq FROM ledger WHERE chain_id = $1 ORDER BY chain_seq DESC LIMIT 1", [chain]);
  const prev: string = last.rows[0]?.hash ?? GENESIS;
  const n = Number(last.rows[0]?.chain_seq ?? 0) + 1;
  const body = canonical({
    at: new Date().toISOString(),
    chain,
    n,
    ngo_id: e.ngo_id,
    type: e.type,
    subject_id: e.subject_id ?? null,
    payload: e.payload,
  });
  const hash = hashOf(prev, body);
  const r = await c.query(
    `INSERT INTO ledger(chain_id, chain_seq, ngo_id, type, subject_id, payload, body, client_id, prev_hash, hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING seq`,
    [chain, n, e.ngo_id, e.type, e.subject_id ?? null, JSON.stringify(e.payload), body, e.client_id ?? null, prev, hash],
  );
  return { seq: Number(r.rows[0].seq), chain, n, hash };
}

export interface ChainRow { chain_id: string; chain_seq: any; body: string; prev_hash: string; hash: string }
export type Heads = Record<string, { n: number; hash: string }>;

/**
 * Recompute every chain. Rows must be ordered by chain_id, chain_seq.
 * Returns the first break (or null) and the current head of each chain.
 */
export function verifyChains(rows: ChainRow[]) {
  const heads: Heads = {};
  for (const r of rows) {
    const head = heads[r.chain_id];
    const prev = head?.hash ?? GENESIS;
    const n = (head?.n ?? 0) + 1;
    if (Number(r.chain_seq) !== n || r.prev_hash !== prev || hashOf(prev, r.body) !== r.hash) {
      return { broken: { chain: r.chain_id, n: Number(r.chain_seq) }, heads };
    }
    heads[r.chain_id] = { n, hash: r.hash };
  }
  return { broken: null as null | { chain: string; n: number }, heads };
}

/** One hash that stands for the state of every branch. This is what the witness signs. */
export const rootOf = (heads: Heads) => createHash("sha256").update(canonical(heads)).digest("hex");
