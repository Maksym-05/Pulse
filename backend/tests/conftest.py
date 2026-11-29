import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pulse import db, demo_data  # noqa: E402


@pytest.fixture(scope="session")
def db_path(tmp_path_factory) -> Path:
    p = tmp_path_factory.mktemp("data") / "pulse.db"
    conn = db.connect(p)
    db.init_db(conn)
    db.insert_transactions(conn, demo_data.generate(seed=7, end=date(2026, 11, 28)))
    conn.close()
    return p


@pytest.fixture()
def conn(db_path):
    c = db.connect(db_path, read_only=True)
    yield c
    c.close()
