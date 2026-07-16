import re
import time
import uuid

from rethinkdb import r

from taqueria.db.rethink import TABLE_ORDERS, connect


def normalize_label(raw: str) -> str:
    """Lowercase and collapse internal whitespace in an order label."""
    return re.sub(r"\s+", " ", raw.strip().lower())


def find_open_order(label: str) -> dict | None:
    """Return the open order matching the given label, or None."""
    conn = connect()
    try:
        results = list(
            r.table(TABLE_ORDERS)
            .get_all(label, index="label")
            .filter({"status": "open"})
            .run(conn)
        )
        return results[0] if results else None
    finally:
        conn.close()


def get_order(order_id: str) -> dict | None:
    """Return an order by id, or None if not found."""
    conn = connect()
    try:
        return r.table(TABLE_ORDERS).get(order_id).run(conn)
    finally:
        conn.close()


def open_order(label: str, waiter_phone: str, items: list[dict]) -> dict:
    """
    Create a new open order with at least one item.
    Raises ValueError if an open order with that label already exists.
    """
    existing = find_open_order(label)
    if existing:
        raise ValueError(f"An open order already exists for label: {label!r}")
    doc = {
        "id": str(uuid.uuid4()),
        "label": label,
        "waiter_phone": waiter_phone,
        "status": "open",
        "items": items,
        "created_at": time.time(),
        "closed_at": None,
    }
    conn = connect()
    try:
        r.table(TABLE_ORDERS).insert(doc).run(conn)
        return doc
    finally:
        conn.close()


def append_items(order_id: str, items: list[dict]) -> dict:
    """
    Append items to an existing open order.
    Raises ValueError if the order is not found or is already closed.
    """
    order = get_order(order_id)
    if not order:
        raise ValueError(f"Order not found: {order_id!r}")
    if order["status"] != "open":
        raise ValueError(f"Order is already closed: {order_id!r}")
    conn = connect()
    try:
        result = (
            r.table(TABLE_ORDERS)
            .get(order_id)
            .update({"items": r.row["items"] + items}, return_changes=True)
            .run(conn)
        )
        return result["changes"][0]["new_val"]
    finally:
        conn.close()


def remove_item(order_id: str, product_id: str, quantity: int = 1) -> int:
    """
    Remove up to `quantity` item entries matching product_id from an open order.
    Returns the number of items actually removed.
    Raises ValueError if the order is not found or is already closed.
    """
    order = get_order(order_id)
    if not order:
        raise ValueError(f"Order not found: {order_id!r}")
    if order["status"] != "open":
        raise ValueError(f"Order is already closed: {order_id!r}")
    removed = 0
    remaining = []
    for item in order["items"]:
        if item["product_id"] == product_id and removed < quantity:
            removed += 1
        else:
            remaining.append(item)
    if removed > 0:
        conn = connect()
        try:
            r.table(TABLE_ORDERS).get(order_id).update({"items": remaining}).run(conn)
        finally:
            conn.close()
    return removed


def close_order(order_id: str) -> dict:
    """
    Mark an open order as closed and record closed_at.
    Raises ValueError if the order is not found or already closed.
    """
    order = get_order(order_id)
    if not order:
        raise ValueError(f"Order not found: {order_id!r}")
    if order["status"] != "open":
        raise ValueError(f"Order is already closed: {order_id!r}")
    conn = connect()
    try:
        result = (
            r.table(TABLE_ORDERS)
            .get(order_id)
            .update({"status": "closed", "closed_at": time.time()}, return_changes=True)
            .run(conn)
        )
        return result["changes"][0]["new_val"]
    finally:
        conn.close()


def bill_lines(order: dict) -> list[str]:
    """
    Return Spanish bill lines grouped by (product_name, details) with counts.
    Pure function — no database access.
    Example output line: '- 2 × tacos de asada (sin cebolla)'
    """
    counts: dict[tuple, int] = {}
    for item in order["items"]:
        key = (item["product_name"], item.get("details"))
        counts[key] = counts.get(key, 0) + 1

    lines = []
    for (name, details), count in counts.items():
        if details:
            line = f"- {count} × {name} ({details})"
        else:
            line = f"- {count} × {name}"
        lines.append(line)
    return lines
