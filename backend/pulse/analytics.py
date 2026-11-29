"""Deterministic analytics: overview KPIs, recurring payments, anomaly detection.

None of this uses an LLM. The agent can call these functions as tools, and the
UI shows them directly — numbers you can trust, explained in plain language.
"""

from __future__ import annotations

import math
import re
import sqlite3
import statistics
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta

from .categories import label
from .i18n import L, lang
from .db import TZ
from .iforest import IsolationForest

UA_MONTHS = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень",
             "серпень", "вересень", "жовтень", "листопад", "грудень"]


UA_MONTHS_LOC = ["січні", "лютому", "березні", "квітні", "травні", "червні", "липні", "серпні",
                 "вересні", "жовтні", "листопаді", "грудні"]


EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
             "October", "November", "December"]


def month_label(ym: str) -> str:
    y, m = ym.split("-")
    if lang() == "en":
        return f"{EN_MONTHS[int(m) - 1]} {y}"
    return f"{UA_MONTHS[int(m) - 1]} {y}"


def month_loc(ym: str) -> str:
    """Locative case: "у жовтні 2026"."""
    y, m = ym.split("-")
    if lang() == "en":
        return f"{EN_MONTHS[int(m) - 1]} {y}"
    return f"{UA_MONTHS_LOC[int(m) - 1]} {y}"


def _rows(conn: sqlite3.Connection, sql: str, params: tuple = ()) -> list[dict]:
    return [dict(r) for r in conn.execute(sql, params).fetchall()]


# Overview

def overview(conn: sqlite3.Connection) -> dict:
    months = _rows(conn, """
        SELECT month,
               ROUND(SUM(CASE WHEN amount < 0 AND category NOT IN ('transfers','cash')
                              THEN -amount ELSE 0 END), 2) AS spent,
               ROUND(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 2) AS income
        FROM transactions GROUP BY month ORDER BY month""")
    if not months:
        return {"empty": True}
    cur, prev = months[-1], (months[-2] if len(months) > 1 else None)
    last = conn.execute("SELECT balance, date FROM transactions ORDER BY ts DESC LIMIT 1").fetchone()

    def cats(month: str) -> dict[str, float]:
        return {r["category"]: r["spent"] for r in _rows(
            conn, "SELECT category, spent FROM monthly_by_category WHERE month = ?", (month,))}

    cur_c, prev_c = cats(cur["month"]), cats(prev["month"]) if prev else {}
    categories = sorted(
        ({"category": k, "label": label(k), "spent": v, "prev": prev_c.get(k, 0.0)}
         for k, v in cur_c.items()),
        key=lambda x: -x["spent"],
    )
    daily = _rows(conn, """
        SELECT date, ROUND(SUM(spent), 2) AS spent FROM expenses
        WHERE date > date((SELECT MAX(date) FROM transactions), '-30 day')
        GROUP BY date ORDER BY date""")
    merchants = _rows(conn, """
        SELECT description AS merchant, category, ROUND(SUM(spent), 2) AS spent, COUNT(*) AS n
        FROM expenses WHERE date > date((SELECT MAX(date) FROM transactions), '-30 day')
        GROUP BY description ORDER BY spent DESC LIMIT 6""")
    # Same-day-of-month comparison, so a half-finished month is compared fairly.
    day_of_month = int(last["date"][8:10])
    prev_same_period = None
    if prev:
        prev_same_period = conn.execute("""
            SELECT ROUND(COALESCE(SUM(spent), 0), 2) FROM expenses
            WHERE month = ? AND CAST(substr(date, 9, 2) AS INTEGER) <= ?""",
            (prev["month"], day_of_month)).fetchone()[0]
    full = months[-2] if len(months) > 1 else cur
    return {
        "empty": False,
        "month": cur["month"],
        "month_label": month_label(cur["month"]),
        "as_of": last["date"],
        "balance": last["balance"],
        "spent": cur["spent"],
        "income": cur["income"],
        "prev_month": prev["month"] if prev else None,
        "prev_spent_same_period": prev_same_period,
        "savings_rate_last_full_month": (
            round(1 - full["spent"] / full["income"], 3) if full["income"] else None),
        "months": [dict(m, label=month_label(m["month"])) for m in months],
        "categories": categories,
        "daily": daily,
        "top_merchants": [dict(m, label=label(m["category"])) for m in merchants],
        "tx_count": conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0],
    }


# Recurring payments / subscriptions

def _norm_merchant(s: str) -> str:
    return re.sub(r"[^a-zа-яіїєґ]+", " ", s.lower()).strip()


def recurring(conn: sqlite3.Connection, min_count: int = 3) -> dict:
    rows = _rows(conn, "SELECT ts, date, spent, description, category FROM expenses ORDER BY ts")
    groups: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        groups[_norm_merchant(r["description"])].append(r)

    found = []
    for key, items in groups.items():
        if len(items) < min_count:
            continue
        days = [datetime.fromtimestamp(i["ts"], TZ).date() for i in items]
        gaps = [(b - a).days for a, b in zip(days, days[1:])]
        if not gaps or min(gaps) < 5:
            continue  # several charges a week -> a habit, not a subscription
        med_gap = statistics.median(gaps)
        if 26 <= med_gap <= 35:
            period, per_month = "monthly", 1.0
        elif 6 <= med_gap <= 8:
            period, per_month = "weekly", 30.4 / 7
        else:
            continue
        cv = statistics.pstdev(gaps) / med_gap
        if cv > 0.25:
            continue
        amounts = [i["spent"] for i in items]
        med_amt = statistics.median(amounts)
        if max(abs(a - med_amt) / med_amt for a in amounts[:-1]) > 0.35:
            continue  # amounts too irregular (e.g. a supermarket you visit monthly)
        latest = items[-1]
        price_change = None
        prev_amt = amounts[-2]
        if abs(latest["spent"] - prev_amt) / prev_amt > 0.05 or (
                len(set(round(a) for a in amounts)) > 1 and abs(amounts[0] - latest["spent"]) / amounts[0] > 0.05):
            # find the first charge at the new price
            first_new = next(i for i in items if abs(i["spent"] - latest["spent"]) / latest["spent"] <= 0.03)
            old = [a for a in amounts if abs(a - latest["spent"]) / latest["spent"] > 0.03]
            if old:
                price_change = {"from": round(statistics.median(old), 2), "to": latest["spent"],
                                "since": first_new["date"]}
        kind = "subscription" if latest["category"] in ("subscriptions", "entertainment", "education") else "bill"
        found.append({
            "merchant": latest["description"],
            "category": latest["category"],
            "label": label(latest["category"]),
            "kind": kind,
            "period": period,
            "amount": latest["spent"],
            "monthly_cost": round(latest["spent"] * per_month, 2),
            "count": len(items),
            "first_date": items[0]["date"],
            "last_date": latest["date"],
            "next_date": (days[-1] + timedelta(days=round(med_gap))).isoformat(),
            "price_change": price_change,
        })
    found.sort(key=lambda x: (x["kind"] != "subscription", -x["monthly_cost"]))
    subs = [f for f in found if f["kind"] == "subscription"]
    return {
        "items": found,
        "subscriptions_monthly": round(sum(f["monthly_cost"] for f in subs), 2),
        "subscriptions_yearly": round(sum(f["monthly_cost"] for f in subs) * 12, 2),
        "bills_monthly": round(sum(f["monthly_cost"] for f in found if f["kind"] == "bill"), 2),
    }


# Anomaly detection: Isolation Forest + explainable rules

NIGHT_OK = {"taxi"}  # night-time taxi is normal; a 3 a.m. Apple charge is not
RISKY_MCC = {7995: ("азартні ігри", "gambling"), 6051: ("криптовалюта / квазі-готівка", "crypto / quasi-cash"),
             4829: ("грошовий переказ", "money transfer")}


def anomalies(conn: sqlite3.Connection, top: int = 12) -> dict:
    rows = _rows(conn, """SELECT id, ts, date, hour, spent, mcc, category, description, comment
                          FROM expenses ORDER BY ts""")
    if len(rows) < 30:
        return {"items": [], "model": "isolation-forest", "n": len(rows)}

    by_cat: dict[str, list[float]] = defaultdict(list)
    for r in rows:
        by_cat[r["category"]].append(r["spent"])
    cat_median = {k: statistics.median(v) for k, v in by_cat.items()}
    cat_mad = {k: (statistics.median([abs(x - cat_median[k]) for x in v]) or 1.0) for k, v in by_cat.items()}
    merchant_count = Counter(_norm_merchant(r["description"]) for r in rows)

    def features(r: dict) -> list[float]:
        h = r["hour"] + 0.5
        return [
            math.log1p(r["spent"]),
            math.log((r["spent"] + 1) / (cat_median[r["category"]] + 1)),
            math.sin(2 * math.pi * h / 24),
            math.cos(2 * math.pi * h / 24),
            math.log(merchant_count[_norm_merchant(r["description"])]),
        ]

    X = [features(r) for r in rows]
    forest = IsolationForest(n_trees=200, sample_size=128, seed=42).fit(X)
    scores = forest.score(X)

    # burst detection: >= 3 equal charges at the same merchant within 1 hour
    burst_ids: set[str] = set()
    by_merchant: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_merchant[_norm_merchant(r["description"])].append(r)
    for items in by_merchant.values():
        for i in range(len(items)):
            window = [x for x in items[i:] if x["ts"] - items[i]["ts"] <= 3600
                      and abs(x["spent"] - items[i]["spent"]) < 0.01]
            if len(window) >= 3:
                burst_ids.update(x["id"] for x in window)

    known_recurring = {_norm_merchant(i["merchant"]) for i in recurring(conn)["items"]}
    p99 = sorted(r["spent"] for r in rows)[int(len(rows) * 0.99)]

    out = []
    seen_bursts: set[str] = set()
    for r, s in zip(rows, scores):
        reasons, boost = [], 0.0
        m = _norm_merchant(r["description"])
        routine = m in known_recurring and r["id"] not in burst_ids
        if routine:
            continue  # a known subscription at its usual time and price is not news
        ratio = r["spent"] / cat_median[r["category"]]
        robust_z = (r["spent"] - cat_median[r["category"]]) / (1.4826 * cat_mad[r["category"]])
        if ratio >= 5 and robust_z > 3.5:
            reasons.append(L(f"у {ratio:.1f} раза більше за типову суму в категорії «{label(r['category'])}»",
                             f"{ratio:.1f}× the typical amount in “{label(r['category'])}”"))
            boost += 0.08
        elif r["spent"] >= p99:
            reasons.append(L("одна з найбільших витрат за весь період (топ-1%)", "one of the largest expenses of the whole period (top 1%)"))
            boost += 0.1
        if r["hour"] < 6 and r["category"] not in NIGHT_OK:
            reasons.append(L(f"нічна операція о {r['hour']:02d}:xx", f"night-time payment at {r['hour']:02d}:xx"))
            boost += 0.08
        if merchant_count[_norm_merchant(r["description"])] == 1:
            reasons.append(L("новий продавець — раніше оплат не було", "new merchant — never paid before"))
            boost += 0.03
        count = 1
        if r["id"] in burst_ids:
            if m in seen_bursts:
                continue
            seen_bursts.add(m)
            count = sum(1 for x in by_merchant[m] if x["id"] in burst_ids)
            reasons.append(L(f"{count} однакових списання за годину — схоже на тестування вкраденої картки",
                             f"{count} identical charges within an hour — looks like a stolen card being tested"))
            boost += 0.15
        if r["mcc"] in RISKY_MCC:
            reasons.append(L(f"ризикова категорія: {RISKY_MCC[r['mcc']][0]}", f"risky category: {RISKY_MCC[r['mcc']][1]}"))
            boost += 0.1
        final = min(1.0, s + boost)
        if reasons and final >= 0.62:
            out.append({
                **{k: r[k] for k in ("id", "date", "hour", "spent", "category", "description")},
                "label": label(r["category"]),
                "count": count,
                "total": round(r["spent"] * count, 2),
                "score": round(final, 3),
                "iforest_score": round(s, 3),
                "reasons": reasons,
                "severity": "high" if final >= 0.78 else "medium",
            })
    out.sort(key=lambda x: -x["score"])
    return {"items": out[:top], "model": "isolation-forest (200 trees, ψ=128) + rules",
            "n": len(rows)}


def find_transactions(conn: sqlite3.Connection, ids: list[str]) -> list[dict]:
    q = ",".join("?" * len(ids))
    return _rows(conn, f"SELECT * FROM transactions WHERE id IN ({q})", tuple(ids))


def today() -> date:
    return datetime.now(TZ).date()
