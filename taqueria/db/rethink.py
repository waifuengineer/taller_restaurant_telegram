import time

from rethinkdb import r

from taqueria import config

TABLE_PRODUCTS = "products"
TABLE_WAITERS = "waiters"
TABLE_ORDERS = "orders"
TABLE_TURNS = "turns"


def connect():
    """Return a RethinkDB connection with the configured database pre-selected."""
    return r.connect(
        host=config.RETHINKDB_HOST,
        port=config.RETHINKDB_PORT,
        db=config.RETHINKDB_DB,
    )


def save_turn(
    chat_id: str,
    message: str,
    role: str,
    initial_state: dict,
    final_state: dict,
    reply: str,
) -> None:
    """Insert a turn snapshot into the turns table."""
    doc = {
        "chat_id": chat_id,
        "message": message,
        "role": role,
        "initial_state": initial_state,
        "final_state": final_state,
        "reply": reply,
        "created_at": time.time(),
    }
    conn = connect()
    try:
        r.table(TABLE_TURNS).insert(doc).run(conn)
    finally:
        conn.close()
