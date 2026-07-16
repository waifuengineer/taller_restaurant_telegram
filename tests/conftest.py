import os

# Set env vars BEFORE any taqueria import so config reads test values at module load.
os.environ["RETHINKDB_DB"] = "taqueria_test"
os.environ["REDIS_URL"] = "redis://localhost:6381/1"
os.environ["ADMIN_PHONE"] = "+5219999999999"

import redis
import pytest
from rethinkdb import r

from taqueria import config
from taqueria.db import setup as db_setup
from taqueria.db.rethink import (
    TABLE_ORDERS,
    TABLE_PRODUCTS,
    TABLE_TURNS,
    TABLE_WAITERS,
    connect,
)


@pytest.fixture(scope="session", autouse=True)
def setup_db():
    """Run idempotent DB setup once per test session."""
    db_setup.setup()


@pytest.fixture(autouse=True)
def clean_state(setup_db):
    """Truncate all tables and flush Redis db 1 before each test."""
    conn = connect()
    try:
        for table in [TABLE_PRODUCTS, TABLE_WAITERS, TABLE_ORDERS, TABLE_TURNS]:
            r.table(table).delete().run(conn)
    finally:
        conn.close()

    redis.Redis.from_url(config.REDIS_URL).flushdb()
