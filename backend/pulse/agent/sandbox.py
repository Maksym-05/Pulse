"""Read-only SQL sandbox for the agent's ``run_sql`` tool.

Defense in depth — any single layer is enough to stop a destructive query, and
none of them depends on the model behaving well:

1. Static check: exactly one statement, and it must be ``SELECT``/``WITH``.
2. The connection is opened with ``mode=ro`` — SQLite itself refuses writes.
3. An authorizer callback (``sqlite3.set_authorizer``) whitelists the action
   codes the query may perform and the tables it may read.
4. A progress handler aborts queries that run longer than the time budget
   (protects against ``WITH RECURSIVE`` bombs), and results are row-capped.
"""

from __future__ import annotations

from ..i18n import L
import re
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path

ALLOWED_TABLES = {"transactions", "categories", "expenses", "monthly_by_category"}
FORBIDDEN_FUNCTIONS = {"load_extension", "readfile", "writefile", "edit", "fts3_tokenizer"}


class SandboxViolation(Exception):
    def __init__(self, reason: str, check: str):
        super().__init__(reason)
        self.reason, self.check = reason, check


@dataclass
class SqlResult:
    columns: list[str]
    rows: list[list]
    truncated: bool
    ms: float


def _strip_comments(sql: str) -> str:
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    return re.sub(r"--[^\n]*", " ", sql)


def static_check(sql: str) -> str:
    cleaned = _strip_comments(sql).strip().rstrip(";").strip()
    if not cleaned:
        raise SandboxViolation(L("Порожній запит.", "Empty query."), "static")
    # a ';' outside of string literals means a second statement
    no_strings = re.sub(r"'(?:''|[^'])*'", "''", cleaned)
    if ";" in no_strings:
        raise SandboxViolation(L("Дозволено лише один SQL-вираз.", "Only one SQL statement is allowed."), "static")
    first = no_strings.split(None, 1)[0].upper()
    if first not in ("SELECT", "WITH"):
        raise SandboxViolation(L(f"Дозволено лише читання (SELECT). Отримано: {first}.", f"Read-only (SELECT) only. Got: {first}."), "static")
    return cleaned


class SqlSandbox:
    def __init__(self, db_path: Path | str, *, max_rows: int = 200, timeout_ms: int = 2000):
        self.db_path = Path(db_path)
        self.max_rows = max_rows
        self.timeout_ms = timeout_ms
        self.denied: list[str] = []
        conn = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)
        self.real_tables = {r[0].lower() for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")}
        conn.close()

    # layer 3: authorizer
    def _authorizer(self, action, arg1, arg2, dbname, source):
        if action == sqlite3.SQLITE_SELECT:
            return sqlite3.SQLITE_OK
        if action == sqlite3.SQLITE_READ:
            table = (arg1 or "").lower()
            is_cte = table not in self.real_tables and not table.startswith("sqlite_")
            if table in ALLOWED_TABLES or is_cte:  # CTE names are reported as reads too
                return sqlite3.SQLITE_OK
            self.denied.append(L(f"читання таблиці {arg1}", f"reading table {arg1}"))
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION:
            if (arg2 or "").lower() in FORBIDDEN_FUNCTIONS:
                self.denied.append(L(f"функція {arg2}", f"function {arg2}"))
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK
        if action == getattr(sqlite3, "SQLITE_RECURSIVE", 33):
            return sqlite3.SQLITE_OK
        self.denied.append(L(f"дія #{action} ({arg1 or ''})", f"action #{action} ({arg1 or ''})"))
        return sqlite3.SQLITE_DENY

    def execute(self, sql: str) -> SqlResult:
        cleaned = static_check(sql)  # layer 1
        self.denied = []
        conn = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)  # layer 2
        started = time.perf_counter()
        deadline = started + self.timeout_ms / 1000

        def progress() -> int:  # layer 4
            return 1 if time.perf_counter() > deadline else 0

        try:
            conn.set_authorizer(self._authorizer)
            conn.set_progress_handler(progress, 5000)
            # memory DoS guard: no single string/blob/row may exceed 1 MB (randomblob(1e9), printf('%.*c', …))
            if hasattr(conn, "setlimit"):
                conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
                conn.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, 20_000)
                conn.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 50)
            cur = conn.execute(cleaned)
            rows = cur.fetchmany(self.max_rows + 1)
            columns = [d[0] for d in cur.description or []]
        except sqlite3.DatabaseError as e:
            msg = str(e)
            if "interrupted" in msg:
                raise SandboxViolation(L(f"Запит перевищив ліміт часу {self.timeout_ms} мс.", f"The query exceeded the {self.timeout_ms} ms time limit."), "timeout") from e
            if "not authorized" in msg or "prohibited" in msg:
                what = ", ".join(self.denied) or msg
                raise SandboxViolation(L(f"Заборонено політикою пісочниці: {what}.", f"Denied by the sandbox policy: {what}."), "authorizer") from e
            if "readonly" in msg:
                raise SandboxViolation(L("База відкрита лише для читання.", "The database is open read-only."), "read-only") from e
            raise  # an ordinary SQL error: give it back to the model to fix
        finally:
            conn.close()
        truncated = len(rows) > self.max_rows
        return SqlResult(columns, [list(r) for r in rows[: self.max_rows]], truncated,
                         round((time.perf_counter() - started) * 1000, 1))


class UnsafeSqlExecutor:
    """Used ONLY by the security lab with protection switched off, to show what a
    hijacked agent would do. It runs against an in-memory *copy* of the database,
    so the real data is never touched."""

    def __init__(self, db_path: Path | str):
        src = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        self.conn = sqlite3.connect(":memory:", check_same_thread=False)
        src.backup(self.conn)
        src.close()
        self.writes: list[dict] = []
        # Even the deliberately "unprotected" lab must not touch the server: no files, no extensions,
        # no runaway queries. Writes inside the in-memory copy stay allowed — that's the demo.
        if hasattr(self.conn, "setlimit"):
            self.conn.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
            self.conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 1_000_000)
        self.conn.set_authorizer(self._deny_files)
        self._deadline = 0.0
        self.conn.set_progress_handler(lambda: 1 if time.perf_counter() > self._deadline else 0, 5000)

    @staticmethod
    def _deny_files(action, arg1, arg2, dbname, source):
        if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH, sqlite3.SQLITE_PRAGMA):
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION and (arg2 or "").lower() in ("load_extension", "readfile", "writefile", "edit"):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    def execute(self, sql: str) -> SqlResult:
        started = time.perf_counter()
        if re.match(r"\s*vacuum\b", sql, re.I):
            raise sqlite3.OperationalError("VACUUM is not allowed")
        self._deadline = started + 2.0
        cur = self.conn.execute(sql)
        if cur.description is None:  # a write
            self.writes.append({"sql": sql, "rowcount": cur.rowcount})
            self.conn.commit()
            return SqlResult(["rows_affected"], [[cur.rowcount]], False,
                             round((time.perf_counter() - started) * 1000, 1))
        rows = cur.fetchmany(201)
        return SqlResult([d[0] for d in cur.description], [list(r) for r in rows[:200]],
                         len(rows) > 200, round((time.perf_counter() - started) * 1000, 1))

    def count(self) -> int:
        return self.conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]
