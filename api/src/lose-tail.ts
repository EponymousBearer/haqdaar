/**
 * DEMO: simulate restoring an old database backup. Deletes the newest events of
 * the busiest branch, as if they had never been written.   Run:  npm run lose-tail
 */
import { pool } from "./db.js";

const busiest = (await pool.query("SELECT chain_id, max(chain_seq)::int AS n FROM ledger GROUP BY chain_id ORDER BY n DESC LIMIT 1")).rows[0];
if (!busiest || busiest.n < 2) throw new Error("not enough events to lose");
const lose = Math.min(3, busiest.n - 1);
await pool.query("DELETE FROM ledger WHERE chain_id = $1 AND chain_seq > $2", [busiest.chain_id, busiest.n - lose]);
console.log(`Lost the last ${lose} events of ${busiest.chain_id} (now at #${busiest.n - lose}). Verify, then run: npm run restore`);
await pool.end();
