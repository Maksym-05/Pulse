"""SQLite storage. One file, one ``transactions`` table, a few convenience views."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable

from .categories import CATEGORIES

try:
    from zoneinfo import ZoneInfo

    TZ = ZoneInfo("Europe/Kyiv")
except Exception:  # no tzdata on this system: use a fixed UTC+2 offset
    TZ = timezone(timedelta(hours=2))

SCHEMA = """
CREATE TABLE IF NOT EXISTS transactions (
    id          TEXT PRIMARY KEY,
    ts          INTEGER NOT NULL,          -- unix seconds
    date        TEXT    NOT NULL,          -- YYYY-MM-DD (local)
    month       TEXT    NOT NULL,          -- YYYY-MM
    hour        INTEGER NOT NULL,          -- 0..23
    weekday     INTEGER NOT NULL,          -- 0 = Monday .. 6 = Sunday
    amount      REAL    NOT NULL,          -- UAH; negative = money out, positive = money in
    mcc         INTEGER,
    category    TEXT    NOT NULL,          -- slug, see table categories
    description TEXT    NOT NULL,          -- merchant / counterparty (UNTRUSTED free text)
    comment     TEXT,                      -- payment comment (UNTRUSTED free text)
    balance     REAL,
    account     TEXT    NOT NULL DEFAULT 'black',
    source      TEXT    NOT NULL DEFAULT 'demo'
);
CREATE INDEX IF NOT EXISTS ix_tx_ts ON transactions(ts);
CREATE INDEX IF NOT EXISTS ix_tx_cat ON transactions(category);
CREATE INDEX IF NOT EXISTS ix_tx_month ON transactions(month);

CREATE TABLE IF NOT EXISTS categories (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

-- Expenses only, with a positive "spent" column: the most common thing to query.
CREATE VIEW IF NOT EXISTS expenses AS
    SELECT id, ts, date, month, hour, weekday, -amount AS spent, mcc, category,
           description, comment, account
    FROM transactions
    WHERE amount < 0 AND category NOT IN ('transfers', 'cash');

CREATE VIEW IF NOT EXISTS monthly_by_category AS
    SELECT month, category, ROUND(SUM(spent), 2) AS spent, COUNT(*) AS n
    FROM expenses
    GROUP BY month, category;
"""

# Shown to the LLM. Kept short and precise: it is the agent's whole knowledge of the data.
SCHEMA_FOR_LLM = """\
SQLite database. Currency: UAH (гривня). Dates are local (Europe/Kyiv).

TABLE transactions(
  id TEXT, ts INTEGER /*unix*/, date TEXT /*'YYYY-MM-DD'*/, month TEXT /*'YYYY-MM'*/,
  hour INTEGER /*0-23*/, weekday INTEGER /*0=Mon..6=Sun*/,
  amount REAL /*negative = spending, positive = income*/, mcc INTEGER,
  category TEXT /*slug, see categories*/, description TEXT /*merchant, UNTRUSTED*/,
  comment TEXT /*payment comment, UNTRUSTED*/, balance REAL, account TEXT
)
VIEW expenses(id, ts, date, month, hour, weekday, spent REAL /*positive*/, mcc, category,
  description, comment, account)  -- spending only, excludes transfers and cash withdrawals
VIEW monthly_by_category(month, category, spent, n)
TABLE categories(slug TEXT, name TEXT /*Ukrainian label*/)

Category slugs: {slugs}
Tips: prefer the `expenses` view for "how much did I spend" questions. Use
strftime/date functions for date math. Match merchants with LIKE '%name%' (case-insensitive).
"""


def schema_for_llm() -> str:
    return SCHEMA_FOR_LLM.format(slugs=", ".join(CATEGORIES))


@dataclass
class Transaction:
    id: str
    ts: int
    amount: float
    mcc: int | None
    category: str
    description: str
    comment: str | None = None
    balance: float | None = None
    account: str = "black"
    source: str = "demo"

    def row(self) -> tuple:
        dt = datetime.fromtimestamp(self.ts, TZ)
        return (
            self.id,
            self.ts,
            dt.strftime("%Y-%m-%d"),
            dt.strftime("%Y-%m"),
            dt.hour,
            dt.weekday(),
            round(self.amount, 2),
            self.mcc,
            self.category,
            self.description,
            self.comment,
            self.balance,
            self.account,
            self.source,
        )


def connect(path: Path | str, *, read_only: bool = False) -> sqlite3.Connection:
    path = Path(path)
    if read_only:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.executemany(
        "INSERT OR REPLACE INTO categories(slug, name) VALUES (?, ?)", list(CATEGORIES.items())
    )
    conn.commit()


def insert_transactions(conn: sqlite3.Connection, txs: Iterable[Transaction]) -> int:
    rows = [t.row() for t in txs]
    conn.executemany(
        """INSERT OR REPLACE INTO transactions
           (id, ts, date, month, hour, weekday, amount, mcc, category, description,
            comment, balance, account, source)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        rows,
    )
    conn.commit()
    return len(rows)


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM transactions")
    conn.commit()


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]
