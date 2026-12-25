"""Send test-forms/form-*.jpg through the real local pipeline and score them against the answer keys.

Run on the local stack only:  python scripts/score-forms.py
The app never stores a CNIC, so per-digit CNIC scores come from a second, direct call to the same reader.
Paced for the free Gemini tier (15 calls a minute). --rescore scores the saved results again without calling it.
"""
import base64, difflib, json, re, subprocess, sys, time, unicodedata, urllib.request
from pathlib import Path

DIR, API = Path("test-forms"), "http://localhost:3000/api"
FIELDS = ["name", "father_name", "cnic", "phone", "address", "area", "family_size", "need"]


def call(path, body=None):
    req = urllib.request.Request(API + path, json.dumps(body).encode() if body else None, {"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=60))


def norm(s):
    s = unicodedata.normalize("NFC", str(s or "")).replace("ي", "ی").replace("ك", "ک").replace("\u0647", "\u06c1")  # same letters, Arabic and Urdu code points
    return " ".join(re.sub(r"[۔،,.\-]", " ", s).split())


def digits_right(want, got):
    return sum(b.size for b in difflib.SequenceMatcher(None, want, got, autojunk=False).get_matching_blocks())


DIRECT = "import sys,json,base64;from app import extractor as e;open('/tmp/s.jpg','wb').write(base64.b64decode(sys.stdin.read()));r=e.read_photo('/tmp/s.jpg');print(json.dumps(r))"
rows = []
RESCORE = "--rescore" in sys.argv
for f in [] if RESCORE else sorted(DIR.glob("form-*.jpg")):
    key = json.loads(f.with_suffix(".json").read_text(encoding="utf8"))
    b64 = base64.b64encode(f.read_bytes()).decode()
    rid = call("/requests", {"client_id": f"{f.stem}-{time.time()}", "ngo_id": "saylani", "location_id": 1, "photo_b64": b64})["id"]
    t = time.time()
    p = subprocess.run(["docker", "compose", "exec", "-T", "ai", "python", "-c", DIRECT], input=b64, capture_output=True, text=True)
    direct = json.loads(p.stdout) if p.returncode == 0 else {"fields": {}, "error": p.stderr[-200:]}
    while True:
        r = next(x for x in call("/requests?ngo_id=saylani") if x["id"] == rid)
        if r["status"] != "received" or time.time() - t > 60: break
        time.sleep(0.5)
    rows.append({"form": f.stem, "status": r["status"], "want": key["answers"], "crossed": key["crossed_out"], "got": r["fields"] or {},
                 "conf": r["confidence"] or {}, "cnic_direct": re.sub(r"\D", "", direct["fields"].get("cnic", "")), "error": direct.get("error")})
    time.sleep(max(0, 8.4 - (time.time() - t)))
if RESCORE:
    rows = json.loads((DIR / "results.json").read_text(encoding="utf8"))
(DIR / "results.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf8")

print("status:", {s: sum(r["status"] == s for r in rows) for s in {r["status"] for r in rows}}, "| reader errors:", sum(bool(r["error"]) for r in rows))
for k in FIELDS:
    filled = [r for r in rows if r["want"][k]]
    got = lambda r: r["cnic_direct"] if k == "cnic" else r["got"].get(k)
    line = f"{k:12} exact {sum(norm(got(r)) == norm(r['want'][k]) for r in filled)}/{len(filled)}" if filled else f"{k:12} never filled in"
    if k in ("cnic", "phone"):
        line += f" | digits {sum(digits_right(r['want'][k], str(got(r) or '')) for r in filled)}/{sum(len(r['want'][k]) for r in filled)}"
    elif filled:
        ww = [(w, norm(got(r)).split()) for r in filled for w in norm(r["want"][k]).split()]
        line += f" | words {sum(w in g for w, g in ww)}/{len(ww)}"
    empty = [r for r in rows if not r["want"][k]]
    print(line + (f" | left empty: {sum(not got(r) for r in empty)}/{len(empty)} came back empty" if empty else ""))
print("CNIC last 4 stored by the app agree with the direct read:", sum(r["got"].get("cnic_last4", "") == r["cnic_direct"][-4:] for r in rows), "/", len(rows))
checked = [(r, k) for r in rows for k in ("name", "cnic", "phone", "address", "area") if r["want"][k]]
wrong = [(r, k) for r, k in checked if norm(r["cnic_direct"] if k == "cnic" else r["got"].get(k)) != norm(r["want"][k])]
print(f"wrong fields (father_name left out: it is asked for in Roman letters): {len(wrong)}/{len(checked)}, of which NOT highlighted (confidence 0.8 or more): {sum((r['conf'].get(k) or 0) >= 0.8 for r, k in wrong)}")
for r in rows:
    print("\n" + r["form"], r["status"], "crossed out: " + r["crossed"][0] if r["crossed"] else "")
    for k in FIELDS:
        g = r["cnic_direct"] if k == "cnic" else r["got"].get(k)
        if r["want"][k] or g: print(f"  {k:12} want {r['want'][k] or '(empty)'} | got {g or '(empty)'} | conf {r['conf'].get(k)}" + (f" | roman {r['got'].get('name_roman')}" if k == "name" else ""))
