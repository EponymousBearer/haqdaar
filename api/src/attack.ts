/**
 * DEMO: what a dishonest operator would do. Changes one old event and then
 * recomputes every later hash in that branch's chain, so the chain looks
 * perfectly intact again. Only the witness exposes it.   Run:  npm run attack
 */
import { pool } from "./db.js";
import { GENESIS, hashOf } from "./ledger.js";

const all = (await pool.query("SELECT seq, chain_id, chain_seq, body FROM ledger ORDER BY chain_id, chain_seq")).rows;
if (!all.length) throw new Error("ledger is empty");

// Prefer flipping a reviewer's decision; otherwise alter the first event's timestamp.
const target = all.find((r) => r.body.includes('"decision":"merge"')) ?? all[0];
const forged = target.body.includes('"decision":"merge"')
  ? target.body.replace('"decision":"merge"', '"decision":"not_duplicate"')
  : target.body.replace('"at":"20', '"at":"19');

let prev = GENESIS;
const chain = all.filter((r) => r.chain_id === target.chain_id);
for (const r of chain) {
  const body = r.seq === target.seq ? forged : r.body;
  const hash = hashOf(prev, body);
  await pool.query("UPDATE ledger SET body = $2, prev_hash = $3, hash = $4 WHERE seq = $1", [r.seq, body, prev, hash]);
  prev = hash;
}
console.log(`Rewrote ${target.chain_id} #${target.chain_seq} and recomputed ${chain.length} hashes. The chain verifies again; now ask the witness.`);
await pool.end();
