// Sends each photo in a folder through POST /api/requests and prints what the reader extracted.
//   node scripts/read-forms.mjs [folder]      (default: test-forms). Local stack only.
// The CNIC is never stored, so only its last 4 digits can be shown.
import { readdirSync, readFileSync } from "node:fs";
const dir = process.argv[2] ?? "test-forms", api = (process.env.WEB_URL ?? "http://localhost:3000") + "/api";
const files = readdirSync(dir).filter((f) => /\.jpe?g$/i.test(f));
if (!files.length) console.log(`No .jpg files in ${dir}`);
for (const f of files) {
  const send = await fetch(api + "/requests", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: `form-${Date.now()}-${f}`, ngo_id: "saylani", location_id: 1, photo_b64: readFileSync(`${dir}/${f}`).toString("base64") }) });
  const { id } = await send.json();
  let r;
  for (let i = 0; i < 140; i++) {
    r = (await (await fetch(api + "/requests?ngo_id=saylani")).json()).find((x) => x.id === id);
    if (r && !["received", "confirmed"].includes(r.status)) break;
    await new Promise((s) => setTimeout(s, 500));
  }
  const ev = (await (await fetch(api + "/ledger/export")).json()).find((x) => x.subject_id === id && x.type === "form.extracted");
  console.log(`\n${f}  ->  ${r?.status}  (reader: ${ev ? JSON.parse(ev.body).payload.engine : "none"})\n\n| Field | Extracted | Confidence |\n| --- | --- | --- |`);
  for (const k of ["name", "name_roman", "father_name", "cnic", "phone", "address", "area", "family_size", "need"])
    console.log(`| ${k} | ${(k === "cnic" ? (r?.fields?.cnic_last4 ? "…" + r.fields.cnic_last4 : "") : r?.fields?.[k]) || "(empty)"} | ${r?.confidence?.[k] ?? "-"} |`);
}
