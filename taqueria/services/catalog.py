import re
import time

from rethinkdb import r

from taqueria.db.rethink import TABLE_PRODUCTS, TABLE_WAITERS, connect


def add_product(name: str, details: str | None = None) -> dict:
    """
    Insert a new product with a normalized (lowercase, stripped) name.
    Raises ValueError if a product with the same normalized name already exists.
    """
    normalized = name.strip().lower()
    conn = connect()
    try:
        existing = list(r.table(TABLE_PRODUCTS).filter({"name": normalized}).run(conn))
        if existing:
            raise ValueError(f"Product already exists: {normalized!r}")
        doc = {
            "name": normalized,
            "details": details,
            "created_at": time.time(),
        }
        result = r.table(TABLE_PRODUCTS).insert(doc, return_changes=True).run(conn)
        return result["changes"][0]["new_val"]
    finally:
        conn.close()


def list_products() -> list[dict]:
    """Return all products."""
    conn = connect()
    try:
        return list(r.table(TABLE_PRODUCTS).run(conn))
    finally:
        conn.close()


def find_product(product_id: str) -> dict | None:
    """Return a product by its id, or None if not found."""
    conn = connect()
    try:
        return r.table(TABLE_PRODUCTS).get(product_id).run(conn)
    finally:
        conn.close()


def normalize_phone(raw: str) -> str:
    """
    Normalize a phone number: keep a leading '+' and digits only.
    Example: '+52 1 555-000-1111' -> '+521555000111'
    """
    stripped = raw.strip()
    prefix = "+" if stripped.startswith("+") else ""
    digits = re.sub(r"\D", "", stripped)
    return prefix + digits


def add_waiter(phone: str) -> dict:
    """
    Register a waiter by normalized phone (used as primary key).
    Raises ValueError if already registered.
    """
    conn = connect()
    try:
        existing = r.table(TABLE_WAITERS).get(phone).run(conn)
        if existing is not None:
            raise ValueError(f"Waiter already registered: {phone!r}")
        doc = {"id": phone, "created_at": time.time()}
        r.table(TABLE_WAITERS).insert(doc).run(conn)
        return doc
    finally:
        conn.close()


def remove_waiter(phone: str) -> bool:
    """
    Remove a waiter by normalized phone.
    Returns True if deleted, False if not found.
    """
    conn = connect()
    try:
        result = r.table(TABLE_WAITERS).get(phone).delete().run(conn)
        return result["deleted"] > 0
    finally:
        conn.close()


def is_waiter(phone: str) -> bool:
    """Return True if the phone belongs to a registered waiter."""
    conn = connect()
    try:
        return r.table(TABLE_WAITERS).get(phone).run(conn) is not None
    finally:
        conn.close()
