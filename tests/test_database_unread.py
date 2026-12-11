"""Integration tests for pooled MySQL connections.

Run these with a real database:

    RUN_DB_TESTS=1 DB_HOST=... DB_PORT=... DB_USER=... DB_PASSWORD=... \\
        DB_NAME=... pytest tests/test_database_unread.py
"""
import os

import pytest

pytestmark = pytest.mark.skipif(
    os.environ.get('RUN_DB_TESTS') != '1',
    reason='set RUN_DB_TESTS=1 to run against a real database',
)


def test_fetch_one_on_multi_row_query_does_not_break_next_query():
    """fetch_one used to leave unread rows on the connection."""
    from database import Database

    db1 = Database()
    row = db1.fetch_one('SELECT doctor_id, name FROM doctors ORDER BY doctor_id')
    assert row is not None
    db1.close()

    db2 = Database()
    rows = db2.fetch_all('SELECT doctor_id FROM doctors')
    assert isinstance(rows, list)
    assert len(rows) >= 1
    db2.close()


def test_multiple_consecutive_queries_on_pooled_connections():
    from database import Database

    for i in range(5):
        db = Database()
        r = db.fetch_one('SELECT 1 AS ok')
        assert r is not None and r.get('ok') == 1
        db.close()

    db = Database()
    assert db.fetch_all('SELECT 1 AS ok') == [{'ok': 1}]
    db.close()


def test_execute_query_with_select_consumes_result():
    from database import Database

    db = Database()
    # SELECT through execute_query must not leave an unread result behind.
    result = db.execute_query('SELECT 1')
    db.close()

    db2 = Database()
    r = db2.fetch_one('SELECT 2 AS ok')
    assert r is not None and r.get('ok') == 2
    db2.close()


def test_health_style_query_does_not_raise():
    from database import Database

    db = Database()
    row = db.fetch_one('SELECT 1 AS ok')
    assert row == {'ok': 1}
    db.close()
