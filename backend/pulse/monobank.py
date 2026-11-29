"""Client for the public Monobank personal API (https://api.monobank.ua/docs/).

* The personal token is obtained by the user at https://api.monobank.ua/ and is
  used only in memory for the duration of an import. It is never written to disk.
* ``/personal/statement`` accepts a window of at most 31 days + 1 hour and is rate
  limited to one request per 60 seconds, so a 3-month import takes a few minutes.
  The client yields progress events so the UI can show what is going on.
"""

from __future__ import annotations

from .i18n import L
import json
import time
import urllib.error
import urllib.request
from typing import Callable, Iterator

from .categories import category_for_mcc
from .db import Transaction

API = "https://api.monobank.ua"
WINDOW = 31 * 24 * 3600
RATE_LIMIT_SECONDS = 61


class MonobankError(RuntimeError):
    pass


def _get(path: str, token: str) -> object:
    req = urllib.request.Request(API + path, headers={"X-Token": token, "User-Agent": "pulse/0.1"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:300]
        if e.code == 403:
            raise MonobankError(L("Невірний токен Monobank (403).", "Invalid Monobank token (403).")) from e
        if e.code == 429:
            raise MonobankError(L("Monobank обмежує частоту запитів, спробуйте за хвилину.", "Monobank rate-limits requests, try again in a minute.")) from e
        raise MonobankError(f"Monobank API {e.code}: {body}") from e
    except urllib.error.URLError as e:
        raise MonobankError(L("Немає зв'язку з api.monobank.ua: ", "No connection to api.monobank.ua: ") + str(e.reason)) from e


def client_info(token: str) -> dict:
    data = _get("/personal/client-info", token)
    assert isinstance(data, dict)
    return data


def pick_account(info: dict) -> dict:
    """Prefer the UAH black card, then any UAH account."""
    accounts = [a for a in info.get("accounts", []) if a.get("currencyCode") == 980]
    if not accounts:
        raise MonobankError(L("Не знайдено гривневого рахунку.", "No UAH account found."))
    accounts.sort(key=lambda a: (a.get("type") != "black", a.get("type") != "white"))
    return accounts[0]


def to_transaction(item: dict, account_type: str) -> Transaction:
    amount = item["amount"] / 100.0
    mcc = item.get("mcc")
    return Transaction(
        id=f"mono-{item['id']}",
        ts=int(item["time"]),
        amount=amount,
        mcc=mcc,
        category=category_for_mcc(mcc, amount),
        description=str(item.get("description", ""))[:200],
        comment=(str(item["comment"])[:500] if item.get("comment") else None),
        balance=item.get("balance", 0) / 100.0,
        account=account_type,
        source="monobank",
    )


def import_statement(
    token: str,
    days: int = 90,
    *,
    sleep: Callable[[float], None] = time.sleep,
    now: Callable[[], float] = time.time,
) -> Iterator[dict]:
    """Yields progress dicts; the last one has ``{"type": "done", "transactions": [...]}``."""
    yield {"type": "progress", "message": L("Отримую список рахунків…", "Getting the list of accounts…")}
    info = client_info(token)
    account = pick_account(info)
    acc_id, acc_type = account["id"], account.get("type", "black")
    yield {"type": "progress", "message": L("Рахунок: ", "Account: ") + f"{account.get('maskedPan', ['****'])[0]} ({acc_type})"}

    end = int(now())
    start = end - days * 24 * 3600
    txs: dict[str, Transaction] = {}
    windows = []
    cursor = end
    while cursor > start:
        windows.append((max(start, cursor - WINDOW), cursor))
        cursor -= WINDOW

    first = True
    for i, (frm, to) in enumerate(windows, 1):
        while True:  # the API returns at most 500 items per call; page backwards
            if not first:
                yield {"type": "progress",
                       "message": L(f"Пауза {RATE_LIMIT_SECONDS} с — ліміт Monobank API (вікно {i}/{len(windows)})", f"Waiting {RATE_LIMIT_SECONDS} s — Monobank API limit (window {i}/{len(windows)})")}
                sleep(RATE_LIMIT_SECONDS)
            first = False
            items = _get(f"/personal/statement/{acc_id}/{frm}/{to}", token)
            assert isinstance(items, list)
            for it in items:
                t = to_transaction(it, acc_type)
                txs[t.id] = t
            yield {"type": "progress", "message": L(f"Вікно {i}/{len(windows)}: +{len(items)} операцій", f"Window {i}/{len(windows)}: +{len(items)} transactions")}
            if len(items) < 500:
                break
            to = min(int(it["time"]) for it in items) - 1
    yield {"type": "done", "transactions": sorted(txs.values(), key=lambda t: t.ts)}
