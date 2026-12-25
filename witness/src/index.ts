/**
 * Khidmat witness. Run by a SECOND organisation, on its own machine.
 *
 * It shares no code, database or secret with the Khidmat API. On each run it:
 *   1. downloads the public ledger and recomputes every chain itself,
 *   2. checks that everything it signed last time is still there, unchanged,
 *   3. signs the new root with its own key and sends the signature back,
 *   4. keeps its own copy of the ledger, which can restore a lost tail.
 * If step 1 or 2 fails it refuses to sign and says why.
 */
import Fastify from "fastify";
import cors from "@fastify/cors";
import nacl from "tweetnacl";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const API = process.env.API_URL ?? "http://localhost:4000";
const NAME = process.env.WITNESS_NAME ?? "other-ngo";
const DATA = process.env.DATA_DIR ?? "/tmp/khidmat-witness";
const GENESIS = "0".repeat(64);

// The secret never leaves this process. Only the public key is shared, and the
// verifiers pin it. For a real deployment set WITNESS_SEED to a long random value
// on the witness's machine and publish the public key this prints at startup.
const seed = createHash("sha256").update(process.env.WITNESS_SEED ?? "dev-witness-seed").digest();
const keys = nacl.sign.keyPair.fromSeed(new Uint8Array(seed));
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const publicKey = b64u(keys.publicKey);

type Heads = Record<string, { n: number; hash: string }>;

function canonical(v: any): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

async function load(name: string): Promise<any | null> {
  try { return JSON.parse(await readFile(`${DATA}/${name}`, "utf8")); } catch { return null; }
}
async function save(name: string, value: any) {
  await mkdir(DATA, { recursive: true });
  await writeFile(`${DATA}/${name}`, JSON.stringify(value));
}

async function run() {
  const rows: any[] = await (await fetch(`${API}/ledger/export`)).json();

  // 1. Recompute every chain. We trust nothing the operator says about its own ledger.
  const heads: Heads = {};
  for (const r of rows) {
    const prev = heads[r.chain_id]?.hash ?? GENESIS;
    const n = (heads[r.chain_id]?.n ?? 0) + 1;
    if (Number(r.chain_seq) !== n || r.prev_hash !== prev || sha(prev + r.body) !== r.hash) {
      return { ok: false, signed: false, reason: `Chain is broken at ${r.chain_id} #${r.chain_seq}.` };
    }
    heads[r.chain_id] = { n, hash: r.hash };
  }

  // 2. Everything we signed before must still be there, byte for byte.
  const last = await load("state.json");
  for (const [chain, h] of Object.entries((last?.heads ?? {}) as Heads)) {
    const row = rows.find((r) => r.chain_id === chain && Number(r.chain_seq) === h.n);
    if (!row) return { ok: false, signed: false, reason: `The ledger is behind what I signed: ${chain} #${h.n} is missing. Restore from my copy.` };
    if (row.hash !== h.hash) return { ok: false, signed: false, reason: `History was rewritten: ${chain} #${h.n} is not what I signed on ${last.at}.` };
  }

  // 3. Sign the root of all branch heads.
  const root = sha(canonical(heads));
  const signature = b64u(nacl.sign.detached(new Uint8Array(Buffer.from(`khidmat-root|${root}`)), keys.secretKey));
  const at = new Date().toISOString();

  // 4. Keep our own copy before telling anyone.
  await save("ledger-copy.json", rows);
  await save("state.json", { heads, root, at });

  const res = await fetch(`${API}/witness`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ witness: NAME, root, heads, signature }),
  });
  if (!res.ok) return { ok: false, signed: true, reason: `Signed, but the operator rejected it: ${(await res.json().catch(() => ({}))).error ?? res.status}` };
  return { ok: true, signed: true, witness: NAME, events: rows.length, chains: Object.keys(heads).length, root, at };
}

const app = Fastify({ logger: true });
await app.register(cors, { origin: true });

app.get("/health", async () => ({ ok: true, witness: NAME }));
app.get("/public-key", async () => ({ witness: NAME, alg: "Ed25519", key: publicKey }));
app.get("/status", async () => (await load("state.json")) ?? { signed: false });
/** Our copy of the ledger. It holds no personal data, so it is safe to hand back. */
app.get("/copy", async () => (await load("ledger-copy.json")) ?? []);
/** Called by a schedule (n8n, cron). GET also works so it is easy to trigger by hand. */
app.post("/run", run);
app.get("/run", run);

console.log(`Witness "${NAME}" public key (pin this in the verifiers): ${publicKey}`);
await app.listen({ port: Number(process.env.PORT ?? 7000), host: "0.0.0.0" });
