"""form.confirmed -> score against known families -> duplicate.flagged or request.approved.

The matcher only suggests. It never rejects anyone: every flag goes to a person,
and every flag carries the reasons that person needs to decide.
"""
import re

from rapidfuzz import fuzz

from .common import api, db

THRESHOLD = 0.60

# Common spellings of the same name. Extend this from real forms.
VARIANTS = {
    "mohammad": "muhammad", "mohammed": "muhammad", "muhammed": "muhammad", "mohamad": "muhammad",
    "mohd": "muhammad", "muhd": "muhammad", "md": "muhammad", "m": "muhammad",
    "ahmad": "ahmed", "husain": "hussain", "hussein": "hussain", "hossain": "hussain", "husnain": "hasnain",
    "sayed": "syed", "saiyed": "syed", "rasul": "rasool", "gulam": "ghulam", "abdull": "abdul",
    "fatma": "fatima", "ayesha": "aisha", "aysha": "aisha", "bb": "bibi", "khatun": "khatoon",
}


def norm_name(s: str | None) -> str:
    s = re.sub(r"[^a-z\s]", " ", (s or "").lower())
    return " ".join(VARIANTS.get(t, t) for t in s.split())


def score(req: dict, hh: dict) -> tuple[float, list[dict]]:
    """Return a 0-1 score and the reasons behind it."""
    f = req.get("fields") or {}
    if req.get("cnic_token") and req["cnic_token"] == hh.get("cnic_token"):
        return 1.0, [{"field": "cnic", "detail": "Same CNIC", "points": 1.0}]

    total, reasons = 0.0, []

    name = fuzz.token_sort_ratio(norm_name(f.get("name_roman")), norm_name(hh.get("name_roman"))) / 100
    if name >= 0.6:
        total += 0.45 * name
        reasons.append({"field": "name", "detail": f"Name {round(name * 100)}% similar", "points": round(0.45 * name, 2)})

    if f.get("father_name") and hh.get("father_name"):
        father = fuzz.token_sort_ratio(norm_name(f["father_name"]), norm_name(hh["father_name"])) / 100
        if father >= 0.7:
            total += 0.15 * father
            reasons.append({"field": "father_name", "detail": f"Father's name {round(father * 100)}% similar", "points": round(0.15 * father, 2)})

    if req.get("phone_token") and req["phone_token"] == hh.get("phone_token"):
        total += 0.25
        reasons.append({"field": "phone", "detail": "Same phone number", "points": 0.25})

    if f.get("address") and hh.get("address"):
        addr = fuzz.token_set_ratio(f["address"].lower(), hh["address"].lower()) / 100
        if addr >= 0.6:
            total += 0.10 * addr
            reasons.append({"field": "address", "detail": f"Address {round(addr * 100)}% similar", "points": round(0.10 * addr, 2)})

    if f.get("family_size") and f.get("family_size") == hh.get("family_size"):
        total += 0.05
        reasons.append({"field": "family_size", "detail": "Same family size", "points": 0.05})

    return round(min(total, 1.0), 2), reasons


def run(request_id: str) -> None:
    with db() as conn:
        req = conn.execute(
            "SELECT id, ngo_id, status, fields, cnic_token, phone_token FROM requests WHERE id = %s", (request_id,)
        ).fetchone()
        if not req or req["status"] != "confirmed":
            return

        candidates: list[dict] = []

        # Same NGO: full comparison. Fine for a demo; add blocking (same area,
        # same first name token) before this table reaches tens of thousands of rows.
        own = conn.execute(
            "SELECT id, name_roman, father_name, address, family_size, cnic_token, phone_token "
            "FROM households WHERE ngo_id = %s LIMIT 5000", (req["ngo_id"],)
        ).fetchall()
        for hh in own:
            s, reasons = score(req, hh)
            if s >= THRESHOLD:
                candidates.append({"household_id": str(hh["id"]), "score": s, "reasons": reasons, "cross_ngo": False})

        # Other NGOs: tokens only. We learn that a match exists, never who they recorded.
        other = conn.execute(
            "SELECT ngo_id, cnic_token, phone_token FROM households "
            "WHERE ngo_id <> %s AND ((cnic_token IS NOT NULL AND cnic_token = %s) OR (phone_token IS NOT NULL AND phone_token = %s))",
            (req["ngo_id"], req["cnic_token"], req["phone_token"]),
        ).fetchall()
        for hh in other:
            same_cnic = req["cnic_token"] and req["cnic_token"] == hh["cnic_token"]
            candidates.append({
                "household_id": None,
                "score": 1.0 if same_cnic else 0.8,
                "reasons": [{"field": "cnic" if same_cnic else "phone",
                             "detail": ("Same CNIC" if same_cnic else "Same phone number") + " registered with another organisation",
                             "points": 1.0 if same_cnic else 0.8}],
                "cross_ngo": True,
                "other_ngo": hh["ngo_id"],
            })

    candidates.sort(key=lambda c: -c["score"])
    api.post(f"/internal/requests/{request_id}/matched", json={"candidates": candidates[:5]}).raise_for_status()
