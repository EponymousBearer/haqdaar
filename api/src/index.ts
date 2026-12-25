import Fastify from "fastify";
import cors from "@fastify/cors";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import type pg from "pg";
import { pool, tx } from "./db.js";
import { append, chainOf, hashOf, rootOf, verifyChains, type Heads } from "./ledger.js";
import { digits, normPhone, passPublicKey, signPass, token, verifyPass, witnessMessage, witnessVerify } from "./crypto.js";
import { startRelay } from "./relay.js";

const PHOTO_DIR = process.env.PHOTO_DIR ?? "/tmp/khidmat-photos";
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN ?? "dev-internal-token";
const CONFIRM_BELOW = 0.8; // fields under this are highlighted, so a person checks them first
const EXTRACTION_REASONS = ["blank_photo"]; // fixed codes only: the reason goes into the public ledger

const app = Fastify({ logger: true, bodyLimit: 12 * 1024 * 1024 });
await app.register(cors, { origin: true });

// ---------------------------------------------------------------- helpers

/** Ledger payloads are public, so request text never goes in unchecked. Only these kinds are accepted. */
const KINDS = ["food", "ration", "medical"];

/** Database ids only: null when absent, undefined when it is not a positive whole number. */
function cleanId(v: any): number | null | undefined {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** A photo can show the full CNIC, so it is deleted once its fields are confirmed. Call after commit. */
async function deletePhoto(path?: string | null) {
  if (!path) return;
  try { await rm(path, { force: true }); } catch (e) { app.log.error(e, "could not delete a form photo"); }
}

const FIELD_KEYS = ["name", "name_roman", "father_name", "phone", "address", "area", "family_size", "need"];

/** Split raw form fields into what we store and what we only tokenise. The CNIC is never stored. */
function splitFields(raw: any) {
  const fields: Record<string, any> = {};
  for (const k of FIELD_KEYS) if (raw?.[k] != null && raw[k] !== "") fields[k] = raw[k];
  if (fields.family_size != null) fields.family_size = Number(fields.family_size) || null;
  if (fields.phone) fields.phone = normPhone(fields.phone);
  if (!fields.name_roman && fields.name) fields.name_roman = fields.name;
  const cnic = digits(raw?.cnic);
  if (cnic) fields.cnic_last4 = cnic.slice(-4);
  return {
    fields,
    cnic_token: cnic.length === 13 ? token(cnic) : null,
    phone_token: fields.phone ? token(fields.phone) : null,
  };
}

/**
 * Fields whose format is wrong, whatever the reader's confidence. The CNIC itself is never stored,
 * but a token is only made from exactly 13 digits, so having a token means the format was right.
 */
function failedChecks(r: any): string[] {
  if (r.status === "received") return []; // not read yet
  const f = r.fields ?? {};
  const size = Number(f.family_size);
  const failed: string[] = [];
  if (!r.cnic_token) failed.push("cnic");
  if (!/^03\d{9}$/.test(f.phone ?? "")) failed.push("phone");
  if (!Number.isInteger(size) || size < 1 || size > 30) failed.push("family_size");
  return failed;
}

async function createHousehold(c: pg.PoolClient, r: any): Promise<string> {
  const f = r.fields ?? {};
  const ins = await c.query(
    `INSERT INTO households(ngo_id, head_name, name_roman, father_name, phone, cnic_token, phone_token, cnic_last4, address, area, family_size)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [r.ngo_id, f.name ?? null, f.name_roman ?? null, f.father_name ?? null, f.phone ?? null, r.cnic_token, r.phone_token,
     f.cnic_last4 ?? null, f.address ?? null, f.area ?? null, f.family_size ?? null],
  );
  return ins.rows[0].id;
}

function internalOnly(req: any, reply: any, done: () => void) {
  if (req.headers["x-internal-token"] !== INTERNAL_TOKEN) {
    reply.code(401).send({ error: "internal endpoint" });
    return;
  }
  done();
}

// ---------------------------------------------------------------- intake

app.get("/health", async () => ({ ok: true }));

app.get("/ngos", async () => (await pool.query("SELECT id, name FROM ngos ORDER BY id DESC")).rows);

app.get("/locations", async (req) => {
  const { ngo_id } = req.query as any;
  return (await pool.query("SELECT id, ngo_id, name, area FROM locations WHERE ($1::text IS NULL OR ngo_id = $1) ORDER BY id", [ngo_id ?? null])).rows;
});

/** Idempotent: the device retries freely after a bad connection, the server keeps one record. */
app.post("/requests", async (req, reply) => {
  const b = req.body as any;
  if (!b?.client_id || !b?.ngo_id) return reply.code(400).send({ error: "client_id and ngo_id are required" });
  const kind = b.kind ?? "food";
  if (!KINDS.includes(kind)) return reply.code(400).send({ error: "kind must be food, ration or medical" });
  const locationId = cleanId(b.location_id);
  if (locationId === undefined) return reply.code(400).send({ error: "location_id is not valid" });

  const existing = await pool.query("SELECT id, status FROM requests WHERE client_id = $1", [b.client_id]);
  if (existing.rows[0]) return { ...existing.rows[0], repeat: true };

  const id = randomUUID();
  let photoPath: string | null = null;
  if (b.photo_b64) {
    await mkdir(PHOTO_DIR, { recursive: true });
    photoPath = `${PHOTO_DIR}/${id}.jpg`;
    await writeFile(photoPath, Buffer.from(String(b.photo_b64).replace(/^data:[^,]+,/, ""), "base64"));
  }
  // The CNIC becomes a token here, before anything is written. `typed` holds only the cleaned
  // fields and the last 4 digits; the worker never sees the CNIC.
  const s = b.fields ? splitFields(b.fields) : null;
  const source = photoPath ? "photo" : "form";
  try {
    await tx(async (c) => {
      await c.query(
        `INSERT INTO requests(id, client_id, ngo_id, location_id, kind, source, typed, fields, cnic_token, phone_token, photo_path)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, b.client_id, b.ngo_id, locationId, kind, source, s ? JSON.stringify(s.fields) : null,
         s?.fields.cnic_last4 ? JSON.stringify({ cnic_last4: s.fields.cnic_last4 }) : null,
         s?.cnic_token ?? null, s?.phone_token ?? null, photoPath],
      );
      await append(c, {
        chain_id: chainOf(locationId), ngo_id: b.ngo_id, type: "request.created", subject_id: id, client_id: b.client_id,
        payload: { kind, source, location_id: locationId },
      });
    });
  } catch (e: any) {
    await deletePhoto(photoPath); // the record was not saved, so do not leave its photo behind
    if (e?.code === "23505") {
      const again = await pool.query("SELECT id, status FROM requests WHERE client_id = $1", [b.client_id]);
      return { ...again.rows[0], repeat: true };
    }
    throw e;
  }
  return { id, status: "received" };
});

app.get("/requests", async (req) => {
  const { status, ngo_id } = req.query as any;
  // An NGO only ever sees its own requests. Other NGOs appear as token matches, never as records.
  const q = await pool.query(
    `SELECT id, ngo_id, location_id, household_id, kind, source, status, fields, confidence, extraction, cnic_token, created_at
       FROM requests WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR ngo_id = $2)
      ORDER BY created_at DESC LIMIT 100`,
    [status ?? null, ngo_id ?? null],
  );
  // The token is used for the check only; it is not sent out.
  return q.rows.map(({ cnic_token, ...r }) => ({ ...r, failed_checks: failedChecks({ ...r, cnic_token }) }));
});

/** A volunteer confirms or corrects the fields the extractor was unsure about. */
app.post("/requests/:id/confirm", async (req, reply) => {
  const { id } = req.params as any;
  const b = req.body as any;
  const s = splitFields(b?.fields ?? {});
  let photo: string | null = null;
  const out = await tx(async (c) => {
    const cur = await c.query("SELECT * FROM requests WHERE id = $1 FOR UPDATE", [id]);
    const r = cur.rows[0];
    if (!r) return null;
    if (r.status !== "needs_confirm") return { id, status: r.status, repeat: true };
    const merged = { ...(r.fields ?? {}), ...s.fields };
    // The photo is deleted below, so do not accept an empty form (for example after a failed reading).
    if (!merged.name && !merged.name_roman) return { missing: true };
    await c.query(
      `UPDATE requests SET fields = $2, cnic_token = COALESCE($3, cnic_token), phone_token = COALESCE($4, phone_token),
              status = 'confirmed', photo_path = NULL, updated_at = now() WHERE id = $1`,
      [id, JSON.stringify(merged), s.cnic_token, s.phone_token],
    );
    await append(c, { chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "form.confirmed", subject_id: id, payload: { by: "volunteer", edited: Object.keys(s.fields) } });
    photo = r.photo_path;
    return { id, status: "confirmed" };
  });
  if (out && "missing" in out) return reply.code(400).send({ error: "fill in at least the name before confirming" });
  await deletePhoto(photo);
  return out ?? reply.code(404).send({ error: "not found" });
});

/**
 * Fix a mistake found later. Nothing is erased: the old and new values are kept in
 * `corrections` with the reason. The ledger records only which fields changed: the
 * reason is free text and could name someone, and the ledger is public.
 */
app.post("/requests/:id/correct", async (req, reply) => {
  const { id } = req.params as any;
  const b = req.body as any;
  if (!b?.reason) return reply.code(400).send({ error: "a reason is required" });
  const s = splitFields(b?.fields ?? {});
  const edited = Object.keys(s.fields);
  if (!edited.length) return reply.code(400).send({ error: "no fields to correct" });
  const out = await tx(async (c) => {
    const cur = await c.query("SELECT * FROM requests WHERE id = $1 FOR UPDATE", [id]);
    const r = cur.rows[0];
    if (!r) return null;
    const before: Record<string, any> = {};
    for (const k of edited) before[k] = r.fields?.[k] ?? null;
    await c.query(
      "INSERT INTO corrections(request_id, before, after, reason, by) VALUES ($1,$2,$3,$4,$5)",
      [id, JSON.stringify(before), JSON.stringify(s.fields), b.reason, "reviewer"],
    );
    await c.query(
      "UPDATE requests SET fields = $2, cnic_token = COALESCE($3, cnic_token), phone_token = COALESCE($4, phone_token), updated_at = now() WHERE id = $1",
      [id, JSON.stringify({ ...(r.fields ?? {}), ...s.fields }), s.cnic_token, s.phone_token],
    );
    await append(c, { chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "record.corrected", subject_id: id, payload: { fields: edited, by: "reviewer" } });
    return { id, corrected: edited };
  });
  return out ?? reply.code(404).send({ error: "not found" });
});

// ---------------------------------------------------------------- review

app.get("/review-queue", async (req) => {
  const { ngo_id } = req.query as any;
  const reqs = await pool.query(
    "SELECT id, ngo_id, location_id, kind, fields, created_at FROM requests WHERE status = 'needs_review' AND ($1::text IS NULL OR ngo_id = $1) ORDER BY created_at",
    [ngo_id ?? null],
  );
  const out: any[] = [];
  for (const r of reqs.rows) {
    const cands = await pool.query(
      `SELECT m.id, m.household_id, m.score, m.reasons, m.cross_ngo, m.other_ngo,
              CASE WHEN m.cross_ngo THEN NULL ELSE h.head_name END  AS head_name,
              CASE WHEN m.cross_ngo THEN NULL ELSE h.name_roman END AS name_roman,
              CASE WHEN m.cross_ngo THEN NULL ELSE h.address END    AS address,
              CASE WHEN m.cross_ngo THEN NULL ELSE h.family_size END AS family_size
         FROM match_candidates m LEFT JOIN households h ON h.id = m.household_id
        WHERE m.request_id = $1 AND m.decision IS NULL ORDER BY m.score DESC`,
      [r.id],
    );
    out.push({ ...r, candidates: cands.rows });
  }
  return out;
});

/** The system only flags. A person decides: merge into an existing family, or keep as a new one. */
app.post("/requests/:id/review", async (req, reply) => {
  const { id } = req.params as any;
  const b = req.body as any;
  if (!["merge", "not_duplicate"].includes(b?.decision)) return reply.code(400).send({ error: "decision must be merge or not_duplicate" });
  const out = await tx(async (c) => {
    const cur = await c.query("SELECT * FROM requests WHERE id = $1 FOR UPDATE", [id]);
    const r = cur.rows[0];
    if (!r) return null;
    if (r.status !== "needs_review") return { id, status: r.status, repeat: true };
    let householdId: string | null = null;
    let status: string;
    if (b.decision === "merge") {
      // Only a household of the same NGO can be linked. A cross-NGO match stays a token, never a record.
      if (b.household_id) {
        const own = await c.query("SELECT id FROM households WHERE id = $1 AND ngo_id = $2", [b.household_id, r.ngo_id]);
        householdId = own.rows[0]?.id ?? null;
      }
      status = "merged";
    } else {
      householdId = await createHousehold(c, r);
      status = "approved";
    }
    await c.query("UPDATE requests SET status = $2, household_id = $3, updated_at = now() WHERE id = $1", [id, status, householdId]);
    await c.query("UPDATE match_candidates SET decision = $2 WHERE request_id = $1", [id, b.decision]);
    await append(c, {
      chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "review.decided", subject_id: id,
      payload: { decision: b.decision, reviewer: "reviewer", household_id: householdId },
    });
    return { id, status, household_id: householdId };
  });
  return out ?? reply.code(404).send({ error: "not found" });
});

// ---------------------------------------------------------------- pass and delivery

app.get("/pass/public-key", async () => ({ alg: "Ed25519", key: passPublicKey }));

app.post("/households/:id/pass", async (req, reply) => {
  const { id } = req.params as any;
  const h = (await pool.query("SELECT id, ngo_id, family_size, area FROM households WHERE id = $1", [id])).rows[0];
  if (!h) return reply.code(404).send({ error: "not found" });
  // The pass carries no name, CNIC or phone: a lost card leaks nothing.
  const pass = signPass({ v: 1, h: h.id, n: h.ngo_id, s: h.family_size ?? null, a: h.area ?? null, iat: Math.floor(Date.now() / 1000) });
  await tx((c) => append(c, { ngo_id: h.ngo_id, type: "pass.issued", subject_id: h.id, payload: {} }));
  return { pass };
});

app.post("/deliveries", async (req, reply) => {
  const b = req.body as any;
  if (!b?.client_id) return reply.code(400).send({ error: "client_id is required" });
  const p = b.pass ? verifyPass(b.pass) : null;
  if (b.pass && !p) return reply.code(400).send({ error: "pass signature is not valid" });
  const householdId: string | null = p?.h ?? b.household_id ?? null;
  const ngoId: string = b.ngo_id ?? p?.n ?? "saylani";
  const kind = b.kind ?? "food";
  if (!KINDS.includes(kind)) return reply.code(400).send({ error: "kind must be food, ration or medical" });
  const locationId = cleanId(b.location_id);
  if (locationId === undefined) return reply.code(400).send({ error: "location_id is not valid" });
  if (!(await pool.query("SELECT 1 FROM ngos WHERE id = $1", [ngoId])).rows[0]) return reply.code(400).send({ error: "unknown ngo_id" });

  const done = await pool.query("SELECT id FROM deliveries WHERE client_id = $1", [b.client_id]);
  if (done.rows[0]) return { id: done.rows[0].id, repeat: true };

  return tx(async (c) => {
    const earlier = householdId
      ? Number((await c.query("SELECT count(*) FROM deliveries WHERE household_id = $1 AND at::date = CURRENT_DATE AND kind = $2", [householdId, kind])).rows[0].count)
      : 0;
    const ins = await c.query(
      "INSERT INTO deliveries(client_id, ngo_id, household_id, location_id, kind) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [b.client_id, ngoId, householdId, locationId, kind],
    );
    await append(c, {
      chain_id: chainOf(locationId), ngo_id: ngoId, type: "delivery.completed", subject_id: householdId, client_id: b.client_id,
      payload: { delivery_id: ins.rows[0].id, location_id: locationId, kind, earlier_today: earlier },
    });
    return { id: ins.rows[0].id, earlier_today: earlier };
  });
});

// ---------------------------------------------------------------- meals and dashboard

app.post("/meal-logs", async (req, reply) => {
  const b = req.body as any;
  const locationId = cleanId(b?.location_id);
  if (!locationId || b.cooked == null || b.served == null) return reply.code(400).send({ error: "location_id, cooked and served are required" });
  const leftover = b.leftover ?? Math.max(0, Number(b.cooked) - Number(b.served));
  await tx(async (c) => {
    // "Today" comes from the database (Asia/Karachi), never from JavaScript, which gives the UTC date.
    const ins = await c.query(
      `INSERT INTO meal_logs(location_id, day, cooked, served, leftover) VALUES ($1,COALESCE($2::date, CURRENT_DATE),$3,$4,$5)
       ON CONFLICT (location_id, day) DO UPDATE SET cooked = EXCLUDED.cooked, served = EXCLUDED.served, leftover = EXCLUDED.leftover
       RETURNING day::text AS day`,
      [locationId, b.day ?? null, b.cooked, b.served, leftover],
    );
    const loc = await c.query("SELECT ngo_id FROM locations WHERE id = $1", [locationId]);
    await append(c, {
      chain_id: chainOf(locationId), ngo_id: loc.rows[0]?.ngo_id ?? "saylani", type: "meal.logged", subject_id: String(locationId),
      payload: { day: ins.rows[0].day, cooked: Number(b.cooked), served: Number(b.served), leftover: Number(leftover) },
    });
  });
  return { ok: true };
});

app.get("/dashboard", async (req) => {
  const ngo = (req.query as any).ngo_id ?? null;
  const locations = await pool.query(
    `SELECT l.id, l.name, l.area,
            f.meals AS forecast_tomorrow, f.explanation,
            y.served AS served_yesterday, y.leftover AS leftover_yesterday
       FROM locations l
       LEFT JOIN forecasts f ON f.location_id = l.id AND f.day = CURRENT_DATE + 1
       LEFT JOIN meal_logs y ON y.location_id = l.id AND y.day = CURRENT_DATE - 1
      WHERE ($1::text IS NULL OR l.ngo_id = $1)
      ORDER BY l.id`,
    [ngo],
  );
  const statuses = await pool.query("SELECT status, count(*)::int AS n FROM requests WHERE ($1::text IS NULL OR ngo_id = $1) GROUP BY status", [ngo]);
  const ledger = await pool.query("SELECT count(*)::int AS n FROM ledger");
  const deliveries = await pool.query("SELECT count(*)::int AS n FROM deliveries WHERE at::date = CURRENT_DATE AND ($1::text IS NULL OR ngo_id = $1)", [ngo]);
  return { locations: locations.rows, statuses: statuses.rows, ledger_events: ledger.rows[0].n, deliveries_today: deliveries.rows[0].n };
});

// ---------------------------------------------------------------- ledger (public)

// Witness public keys are PINNED in configuration. They are never read from the
// database, because whoever controls the database could swap in a key of their own.
const WITNESS_KEYS: Record<string, string> = JSON.parse(
  process.env.WITNESS_KEYS ?? '{"other-ngo":"6kRCNxpvVexThCKLD0HHRi6MJWyvD23MDJyqjZ9UrdQ"}',
);

const exportRows = async () =>
  (await pool.query("SELECT chain_id, chain_seq, ngo_id, type, subject_id, body, prev_hash, hash FROM ledger ORDER BY chain_id, chain_seq")).rows;

/** Compare a signed snapshot with the ledger as it stands now. */
function checkWitness(w: any, rows: any[]) {
  const key = WITNESS_KEYS[w.witness];
  const heads: Heads = w.heads;
  const signature_valid = !!key && rootOf(heads) === w.root && witnessVerify(witnessMessage(w.root), w.signature, key);
  let state: "ok" | "rewritten" | "behind" = "ok";
  let where: string | null = null;
  for (const [chain, h] of Object.entries(heads)) {
    const row = rows.find((r) => r.chain_id === chain && Number(r.chain_seq) === h.n);
    if (!row) { state = "behind"; where = `${chain} #${h.n}`; break; }       // ledger is shorter than what was signed: an old backup
    if (row.hash !== h.hash) { state = "rewritten"; where = `${chain} #${h.n}`; break; } // same position, different content
  }
  return { witness: w.witness, signed_at: w.signed_at, root: w.root, pinned_key: !!key, signature_valid, state, where };
}

/** Anyone can download the chains and recompute them. There is no personal data in them. */
app.get("/ledger/export", exportRows);

app.get("/ledger/verify", async () => {
  const rows = await exportRows();
  const v = verifyChains(rows);
  const sigs = (await pool.query("SELECT DISTINCT ON (witness) witness, root, heads, signature, signed_at FROM witness_signatures ORDER BY witness, id DESC")).rows;
  const witnesses = sigs.map((w) => checkWitness(w, rows));
  return {
    events: rows.length, chains: Object.keys(v.heads).length, intact: v.broken === null, first_break: v.broken,
    root: rootOf(v.heads), witnesses,
    rewritten_after_witness: witnesses.some((w) => w.state === "rewritten"),
    behind_witness: witnesses.some((w) => w.state === "behind"),
  };
});

/**
 * A witness submits its signature over the root of all branch heads. The witness
 * runs on its own machine with its own key (see /witness). We only accept a
 * signature that verifies against the key pinned for that witness.
 */
app.post("/witness", async (req, reply) => {
  const b = req.body as any;
  const key = WITNESS_KEYS[b?.witness];
  if (!key) return reply.code(400).send({ error: "unknown witness: no pinned key" });
  if (!b?.heads || rootOf(b.heads) !== b.root || !witnessVerify(witnessMessage(b.root), b.signature, key)) {
    return reply.code(400).send({ error: "signature does not verify against the pinned key" });
  }
  await tx(async (c) => {
    await c.query("INSERT INTO witness_signatures(witness, root, heads, signature) VALUES ($1,$2,$3,$4)", [b.witness, b.root, JSON.stringify(b.heads), b.signature]);
    await append(c, { ngo_id: b.witness, type: "ledger.witnessed", subject_id: b.root, payload: { witness: b.witness, chains: Object.keys(b.heads).length } });
  });
  return { ok: true };
});

app.get("/witness", async () =>
  (await pool.query("SELECT witness, root, heads, signature, signed_at FROM witness_signatures ORDER BY id DESC LIMIT 50")).rows);

/**
 * Bring back ledger rows that a database restore lost, from a witness's copy.
 * Every row is re-verified against the chain before it is inserted, so a bad copy
 * cannot inject anything. The restore itself is recorded: it is announced, not hidden.
 * Note: this recovers the ledger only. Names and addresses come back from the
 * database's own backups (WAL archiving), not from the witness.
 */
app.post("/internal/ledger/restore", { preHandler: internalOnly }, async (req, reply) => {
  const b = req.body as any;
  const incoming: any[] = [...(b?.rows ?? [])].sort((x, y) => (x.chain_id === y.chain_id ? Number(x.chain_seq) - Number(y.chain_seq) : x.chain_id < y.chain_id ? -1 : 1));
  try {
    const restored = await tx(async (c) => {
      const ranges: Record<string, [number, number]> = {};
      const tip: Record<string, { n: number; hash: string }> = {};
      for (const r of incoming) {
        if (!tip[r.chain_id]) {
          await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [r.chain_id]);
          const last = (await c.query("SELECT chain_seq, hash FROM ledger WHERE chain_id = $1 ORDER BY chain_seq DESC LIMIT 1", [r.chain_id])).rows[0];
          tip[r.chain_id] = { n: Number(last?.chain_seq ?? 0), hash: last?.hash ?? "0".repeat(64) };
        }
        const t = tip[r.chain_id];
        const n = Number(r.chain_seq);
        if (n <= t.n) continue; // we already have it
        if (n !== t.n + 1 || r.prev_hash !== t.hash || hashOf(t.hash, r.body) !== r.hash) {
          throw new Error(`copy does not continue our chain at ${r.chain_id} #${n}`);
        }
        const parsed = JSON.parse(r.body);
        await c.query(
          `INSERT INTO ledger(chain_id, chain_seq, ngo_id, type, subject_id, payload, body, prev_hash, hash, published)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`, // published=true: do not replay old events to the workers
          [r.chain_id, n, parsed.ngo_id, parsed.type, parsed.subject_id, JSON.stringify(parsed.payload), r.body, r.prev_hash, r.hash],
        );
        tip[r.chain_id] = { n, hash: r.hash };
        ranges[r.chain_id] = [ranges[r.chain_id]?.[0] ?? n, n];
      }
      const events = Object.values(ranges).reduce((a, [from, to]) => a + (to - from + 1), 0);
      if (events) await append(c, { ngo_id: "saylani", type: "ledger.restored", payload: { source: "witness", events, ranges } });
      return { events, ranges };
    });
    return restored;
  } catch (e: any) {
    return reply.code(409).send({ error: e.message });
  }
});

// ---------------------------------------------------------------- internal (AI workers only)

app.get("/internal/requests/:id", { preHandler: internalOnly }, async (req, reply) => {
  const { id } = req.params as any;
  const r = (await pool.query("SELECT id, ngo_id, typed, photo_path, status FROM requests WHERE id = $1", [id])).rows[0];
  return r ?? reply.code(404).send({ error: "not found" });
});

app.post("/internal/requests/:id/extracted", { preHandler: internalOnly }, async (req, reply) => {
  const { id } = req.params as any;
  const b = req.body as any;
  const s = splitFields(b?.fields ?? {});
  const confidence: Record<string, number> = b?.confidence ?? {};
  const low = Object.entries(confidence).filter(([k, v]) => (k === "cnic" || FIELD_KEYS.includes(k)) && Number(v) < CONFIRM_BELOW).map(([k]) => k);
  const reason: string | null = EXTRACTION_REASONS.includes(b?.reason) ? b.reason : null;
  const out = await tx(async (c) => {
    const cur = await c.query("SELECT ngo_id, status, location_id, source FROM requests WHERE id = $1 FOR UPDATE", [id]);
    const r = cur.rows[0];
    if (!r) return null;
    if (r.status !== "received") return { id, status: r.status, repeat: true }; // event delivered twice
    // Every photo is confirmed by a person, however sure the reader says it is. Typed forms go straight on.
    const status = r.source === "photo" || low.length ? "needs_confirm" : "confirmed";
    await c.query(
      // Merge, never replace: for a typed form the tokens and last 4 digits were set on arrival.
      `UPDATE requests SET fields = COALESCE(fields, '{}'::jsonb) || $2::jsonb, confidence = $3,
              cnic_token = COALESCE($4, cnic_token), phone_token = COALESCE($5, phone_token), status = $6, typed = NULL,
              extraction = $7, updated_at = now() WHERE id = $1`,
      [id, JSON.stringify(s.fields), JSON.stringify(confidence), s.cnic_token, s.phone_token, status, JSON.stringify(reason ? { reason } : {})],
    );
    await append(c, { chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "form.extracted", subject_id: id, payload: { engine: b?.engine ?? "unknown", low_confidence: low, ...(reason ? { reason } : {}) } });
    if (status === "confirmed") await append(c, { chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "form.confirmed", subject_id: id, payload: { by: "auto", edited: [] } });
    return { id, status };
  });
  return out ?? reply.code(404).send({ error: "not found" });
});

app.post("/internal/requests/:id/matched", { preHandler: internalOnly }, async (req, reply) => {
  const { id } = req.params as any;
  const cands: any[] = (req.body as any)?.candidates ?? [];
  const out = await tx(async (c) => {
    const cur = await c.query("SELECT * FROM requests WHERE id = $1 FOR UPDATE", [id]);
    const r = cur.rows[0];
    if (!r) return null;
    if (r.status !== "confirmed") return { id, status: r.status, repeat: true };
    if (!cands.length) {
      const householdId = await createHousehold(c, r);
      await c.query("UPDATE requests SET status = 'approved', household_id = $2, updated_at = now() WHERE id = $1", [id, householdId]);
      await append(c, { chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "request.approved", subject_id: id, payload: { household_id: householdId, auto: true } });
      return { id, status: "approved" };
    }
    for (const m of cands) {
      await c.query(
        "INSERT INTO match_candidates(request_id, household_id, score, reasons, cross_ngo, other_ngo) VALUES ($1,$2,$3,$4,$5,$6)",
        [id, m.cross_ngo ? null : m.household_id, m.score, JSON.stringify(m.reasons ?? []), !!m.cross_ngo, m.other_ngo ?? null],
      );
    }
    await c.query("UPDATE requests SET status = 'needs_review', updated_at = now() WHERE id = $1", [id]);
    await append(c, {
      chain_id: chainOf(r.location_id), ngo_id: r.ngo_id, type: "duplicate.flagged", subject_id: id,
      payload: { candidates: cands.length, top_score: Math.max(...cands.map((m) => Number(m.score))), cross_ngo: cands.some((m) => m.cross_ngo) },
    });
    return { id, status: "needs_review" };
  });
  return out ?? reply.code(404).send({ error: "not found" });
});

app.post("/internal/forecasts", { preHandler: internalOnly }, async (req) => {
  const items: any[] = (req.body as any)?.forecasts ?? [];
  await tx(async (c) => {
    for (const f of items) {
      await c.query(
        `INSERT INTO forecasts(location_id, day, meals, method, explanation) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (location_id, day) DO UPDATE SET meals = EXCLUDED.meals, method = EXCLUDED.method, explanation = EXCLUDED.explanation, created_at = now()`,
        [f.location_id, f.day, f.meals, f.method ?? null, f.explanation ?? null],
      );
    }
    if (items.length) {
      await append(c, { ngo_id: "saylani", type: "forecast.published", subject_id: items[0].day, payload: { locations: items.length, total_meals: items.reduce((a, f) => a + Number(f.meals), 0) } });
    }
  });
  return { ok: true, count: items.length };
});

// ---------------------------------------------------------------- start

startRelay();
await app.listen({ port: Number(process.env.PORT ?? 4000), host: "0.0.0.0" });
