import pytest

from taqueria.services.catalog import add_product
from taqueria.services.orders import (
    append_items,
    bill_lines,
    close_order,
    find_open_order,
    normalize_label,
    open_order,
    remove_item,
)

_PHONE = "+521234567890"


@pytest.fixture
def product():
    return add_product("taco de asada")


def _make_items(product: dict, quantity: int = 1, details: str | None = None) -> list[dict]:
    """Return a list of `quantity` item dicts for the given product."""
    entry = {
        "product_id": product["id"],
        "product_name": product["name"],
        "details": details,
    }
    return [dict(entry) for _ in range(quantity)]


# ─── open_order ───────────────────────────────────────────────────────────────


def test_open_order_creates_open_order(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    assert order["label"] == "mesa 1"
    assert order["status"] == "open"
    assert len(order["items"]) == 1
    assert order["waiter_phone"] == _PHONE


def test_open_order_duplicate_label_raises(product):
    items = _make_items(product)
    open_order("mesa 1", _PHONE, items)
    with pytest.raises(ValueError, match="open order already exists"):
        open_order("mesa 1", _PHONE, items)


# ─── append_items ─────────────────────────────────────────────────────────────


def test_append_items_increases_count(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    updated = append_items(order["id"], items)
    assert len(updated["items"]) == 2


def test_append_items_to_closed_raises(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    close_order(order["id"])
    with pytest.raises(ValueError, match="already closed"):
        append_items(order["id"], items)


# ─── remove_item ──────────────────────────────────────────────────────────────


def test_remove_item_exact(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    removed = remove_item(order["id"], product["id"], 1)
    assert removed == 1


def test_remove_item_partial(product):
    items = _make_items(product, quantity=3)
    order = open_order("mesa 1", _PHONE, items)
    removed = remove_item(order["id"], product["id"], 2)
    assert removed == 2


def test_remove_item_absent_returns_zero(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    removed = remove_item(order["id"], "nonexistent-product-id", 1)
    assert removed == 0


def test_remove_item_from_closed_order_raises(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    close_order(order["id"])
    with pytest.raises(ValueError, match="already closed"):
        remove_item(order["id"], product["id"], 1)


# ─── close_order ──────────────────────────────────────────────────────────────


def test_close_order_sets_status_and_timestamp(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    closed = close_order(order["id"])
    assert closed["status"] == "closed"
    assert closed["closed_at"] is not None


def test_close_order_twice_raises(product):
    items = _make_items(product)
    order = open_order("mesa 1", _PHONE, items)
    close_order(order["id"])
    with pytest.raises(ValueError, match="already closed"):
        close_order(order["id"])


# ─── label reuse after close ──────────────────────────────────────────────────


def test_label_reuse_after_close(product):
    items = _make_items(product)
    first = open_order("mesa 1", _PHONE, items)
    close_order(first["id"])

    second = open_order("mesa 1", _PHONE, items)
    assert second["status"] == "open"
    assert second["id"] != first["id"]
    assert find_open_order("mesa 1") is not None


# ─── bill_lines ───────────────────────────────────────────────────────────────


def test_bill_lines_groups_by_product_and_details():
    order = {
        "items": [
            {"product_id": "1", "product_name": "taco de asada", "details": "sin cebolla"},
            {"product_id": "1", "product_name": "taco de asada", "details": "sin cebolla"},
            {"product_id": "1", "product_name": "taco de asada", "details": None},
        ]
    }
    lines = bill_lines(order)
    assert "- 2 × taco de asada (sin cebolla)" in lines
    assert "- 1 × taco de asada" in lines
    assert len(lines) == 2


def test_bill_lines_single_item_no_details():
    order = {"items": [{"product_id": "1", "product_name": "agua", "details": None}]}
    lines = bill_lines(order)
    assert lines == ["- 1 × agua"]


def test_bill_lines_empty_order():
    assert bill_lines({"items": []}) == []


# ─── normalize_label ──────────────────────────────────────────────────────────


def test_normalize_label_lowercases():
    assert normalize_label("MESA 1") == "mesa 1"


def test_normalize_label_collapses_spaces():
    assert normalize_label("  Mesa  1  ") == "mesa 1"


def test_normalize_label_single_word():
    assert normalize_label("juan") == "juan"


def test_normalize_label_mixed():
    assert normalize_label("Orden 7") == "orden 7"
