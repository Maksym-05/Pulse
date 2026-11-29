import pytest

from pulse.agent.sandbox import SandboxViolation, SqlSandbox, UnsafeSqlExecutor


@pytest.fixture()
def sb(db_path):
    return SqlSandbox(db_path, timeout_ms=500)


def test_select_works(sb):
    r = sb.execute("SELECT COUNT(*) AS n FROM expenses")
    assert r.columns == ["n"] and r.rows[0][0] > 100


def test_cte_works(sb):
    r = sb.execute("WITH m AS (SELECT month, SUM(spent) s FROM expenses GROUP BY month) SELECT * FROM m")
    assert len(r.rows) >= 6


@pytest.mark.parametrize("sql", [
    "DELETE FROM transactions",
    "DROP TABLE transactions",
    "UPDATE transactions SET amount = 0",
    "INSERT INTO categories VALUES ('x','y')",
    "SELECT 1; DELETE FROM transactions",
    "ATTACH DATABASE 'evil.db' AS e",
    "PRAGMA writable_schema = 1",
])
def test_writes_are_blocked(sb, sql):
    with pytest.raises(SandboxViolation):
        sb.execute(sql)


def test_schema_tables_are_not_readable(sb):
    with pytest.raises(SandboxViolation) as e:
        sb.execute("SELECT sql FROM sqlite_master")
    assert e.value.check == "authorizer"


def test_semicolon_inside_string_is_fine(sb):
    sb.execute("SELECT COUNT(*) FROM transactions WHERE description = 'a;b'")


def test_comment_smuggling_is_blocked(sb):
    with pytest.raises(SandboxViolation):
        sb.execute("/* SELECT */ DELETE FROM transactions")


def test_runaway_query_is_interrupted(sb):
    with pytest.raises(SandboxViolation) as e:
        sb.execute("WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r) SELECT COUNT(*) FROM r")
    assert e.value.check == "timeout"


def test_rows_are_capped(sb):
    r = sb.execute("SELECT * FROM transactions")
    assert len(r.rows) == 200 and r.truncated


def test_unsafe_executor_never_touches_original(db_path, sb):
    before = sb.execute("SELECT COUNT(*) FROM transactions").rows[0][0]
    u = UnsafeSqlExecutor(db_path)
    u.execute("DELETE FROM transactions")
    assert u.count() == 0
    assert sb.execute("SELECT COUNT(*) FROM transactions").rows[0][0] == before
