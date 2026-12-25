"""meal.logged -> tomorrow's meals per location -> forecast.published.

Deliberately simple: the average of the last four same weekdays. With 60 days of
history this is hard to beat, easy to explain to a kitchen manager, and it picks
up the Friday bump on its own. Add a Ramadan flag before Ramadan, not a neural net.
"""
from datetime import timedelta
from statistics import mean

from .common import api, db

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def run() -> int:
    out = []
    with db() as conn:
        # The database decides what day it is (Asia/Karachi), so every service agrees.
        tomorrow = conn.execute("SELECT CURRENT_DATE + 1 AS day").fetchone()["day"]
        for loc in conn.execute("SELECT id, name FROM locations ORDER BY id").fetchall():
            rows = conn.execute(
                "SELECT day, served, leftover FROM meal_logs WHERE location_id = %s AND day >= %s ORDER BY day DESC",
                (loc["id"], tomorrow - timedelta(days=42)),
            ).fetchall()
            if not rows:
                continue
            same = [r["served"] for r in rows if r["day"].weekday() == tomorrow.weekday()][:4]
            if len(same) >= 2:
                meals, method = round(mean(same)), "same-weekday-avg"
                why = f"Average of the last {len(same)} {DAYS[tomorrow.weekday()]}s ({', '.join(map(str, same))})."
            else:
                recent = [r["served"] for r in rows[:7]]
                meals, method = round(mean(recent)), "7-day-avg"
                why = f"Average of the last {len(recent)} days; not enough {DAYS[tomorrow.weekday()]}s on record yet."
            waste = round(mean(r["leftover"] for r in rows[:7]))
            why += f" Leftovers averaged {waste} a day this week."
            out.append({"location_id": loc["id"], "day": tomorrow.isoformat(), "meals": meals, "method": method, "explanation": why})
    if out:
        api.post("/internal/forecasts", json={"forecasts": out}).raise_for_status()
    return len(out)
