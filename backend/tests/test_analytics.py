import random

from pulse import analytics
from pulse.iforest import IsolationForest


def test_iforest_scores_outlier_higher():
    rng = random.Random(1)
    X = [[rng.gauss(0, 1), rng.gauss(0, 1)] for _ in range(300)] + [[8.0, 8.0]]
    scores = IsolationForest(n_trees=100, seed=3).fit(X).score(X)
    assert scores[-1] == max(scores) and scores[-1] > 0.7


def test_recurring_finds_subscriptions_and_price_change(conn):
    r = analytics.recurring(conn)
    names = {i["merchant"] for i in r["items"] if i["kind"] == "subscription"}
    assert {"Netflix", "Spotify", "YouTube Premium", "Apple iCloud+", "OpenAI ChatGPT"} <= names
    assert "АТБ" not in names
    netflix = next(i for i in r["items"] if i["merchant"] == "Netflix")
    assert netflix["price_change"] == {"from": 299.0, "to": 349.0, "since": netflix["price_change"]["since"]}


def test_anomalies_find_planted_cases_only(conn):
    items = analytics.anomalies(conn)["items"]
    found = {i["description"] for i in items}
    assert {"APPLE.COM/BILL", "LUCKYSPIN CASINO LTD", "Comfy"} <= found
    apple = next(i for i in items if i["description"] == "APPLE.COM/BILL")
    assert apple["count"] == 3 and apple["severity"] == "high"
    assert len(items) <= 6  # no flood of false positives


def test_overview(conn):
    o = analytics.overview(conn)
    assert o["month"] == "2026-11" and len(o["months"]) == 6 and o["categories"]
