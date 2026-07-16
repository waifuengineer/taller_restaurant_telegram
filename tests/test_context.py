import redis

from taqueria import config
from taqueria.db.context import (
    clear_active_order,
    clear_pending_items,
    get_active_order,
    get_pending_items,
    set_active_order,
    set_pending_items,
)

_PHONE = "+521234567890"


# ─── Active order pointer ─────────────────────────────────────────────────────


def test_active_order_set_and_get():
    set_active_order(_PHONE, "order-abc-123")
    assert get_active_order(_PHONE) == "order-abc-123"


def test_active_order_clear():
    set_active_order(_PHONE, "order-abc-123")
    clear_active_order(_PHONE)
    assert get_active_order(_PHONE) is None


def test_active_order_not_set_returns_none():
    assert get_active_order(_PHONE) is None


def test_active_order_ttl_is_applied():
    """TTL must be positive — do not sleep, just verify the key has a TTL."""
    set_active_order(_PHONE, "order-abc-123")
    client = redis.Redis.from_url(config.REDIS_URL)
    ttl = client.ttl(f"active_order:{_PHONE}")
    assert ttl > 0


def test_active_order_overwrite():
    set_active_order(_PHONE, "order-first")
    set_active_order(_PHONE, "order-second")
    assert get_active_order(_PHONE) == "order-second"


# ─── Pending items ────────────────────────────────────────────────────────────


def test_pending_items_json_roundtrip():
    items = [
        {"product_id": "abc", "product_name": "taco", "details": None},
        {"product_id": "def", "product_name": "agua", "details": "fría"},
    ]
    set_pending_items(_PHONE, items)
    result = get_pending_items(_PHONE)
    assert result == items


def test_pending_items_clear():
    items = [{"product_id": "abc", "product_name": "taco", "details": None}]
    set_pending_items(_PHONE, items)
    clear_pending_items(_PHONE)
    assert get_pending_items(_PHONE) is None


def test_pending_items_not_set_returns_none():
    assert get_pending_items(_PHONE) is None


def test_pending_items_empty_list_roundtrip():
    set_pending_items(_PHONE, [])
    assert get_pending_items(_PHONE) == []
