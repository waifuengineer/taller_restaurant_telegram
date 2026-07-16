"""
Idempotent database setup: creates the database, tables, and indexes.

Run as: ./venv/bin/python -m taqueria.db.setup
"""
from rethinkdb import r

from taqueria import config
from taqueria.db.rethink import TABLE_ORDERS, TABLE_PRODUCTS, TABLE_TURNS, TABLE_WAITERS


def setup() -> None:
    """Create database, tables, and indexes; safe to run multiple times."""
    conn = r.connect(host=config.RETHINKDB_HOST, port=config.RETHINKDB_PORT)
    try:
        _ensure_db(conn)
        conn.use(config.RETHINKDB_DB)
        _ensure_tables(conn)
        _ensure_indexes(conn)
    finally:
        conn.close()


def _ensure_db(conn) -> None:
    existing = r.db_list().run(conn)
    if config.RETHINKDB_DB not in existing:
        r.db_create(config.RETHINKDB_DB).run(conn)
        print(f"Created database: {config.RETHINKDB_DB}")
    else:
        print(f"Database already exists: {config.RETHINKDB_DB}")


def _ensure_tables(conn) -> None:
    existing = r.db(config.RETHINKDB_DB).table_list().run(conn)
    for table in [TABLE_PRODUCTS, TABLE_WAITERS, TABLE_ORDERS, TABLE_TURNS]:
        if table not in existing:
            r.db(config.RETHINKDB_DB).table_create(table).run(conn)
            print(f"Created table: {table}")
        else:
            print(f"Table already exists: {table}")


def _ensure_indexes(conn) -> None:
    existing = r.db(config.RETHINKDB_DB).table(TABLE_ORDERS).index_list().run(conn)
    if "label" not in existing:
        r.db(config.RETHINKDB_DB).table(TABLE_ORDERS).index_create("label").run(conn)
        r.db(config.RETHINKDB_DB).table(TABLE_ORDERS).index_wait("label").run(conn)
        print("Created index: orders.label")
    else:
        print("Index already exists: orders.label")


if __name__ == "__main__":
    setup()
