/**
 * Bring back lost ledger events from the witness's copy.   Run:  npm run restore
 * The API re-verifies every row against our chain before inserting it, and
 * records a ledger.restored event, so a restore is always visible afterwards.
 */
const WITNESS = process.env.WITNESS_URL ?? "http://localhost:7000";
const API = `http://localhost:${process.env.PORT ?? 4000}`;

const rows = await (await fetch(`${WITNESS}/copy`)).json();
const res = await fetch(`${API}/internal/ledger/restore`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-internal-token": process.env.INTERNAL_TOKEN ?? "dev-internal-token" },
  body: JSON.stringify({ rows, source: WITNESS }),
});
console.log(res.status, JSON.stringify(await res.json()));
