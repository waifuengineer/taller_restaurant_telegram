import json

import redis

from taqueria import config

_client: redis.Redis | None = None


def _redis() -> redis.Redis:
    global _client
    if _client is None:
        _client = redis.Redis.from_url(config.REDIS_URL)
    return _client


def _active_order_key(phone: str) -> str:
    return f"active_order:{phone}"


def _pending_items_key(phone: str) -> str:
    return f"pending_items:{phone}"


def get_active_order(phone: str) -> str | None:
    """Return the active order_id for a waiter phone, or None if unset/expired."""
    value = _redis().get(_active_order_key(phone))
    return value.decode() if value else None


def set_active_order(phone: str, order_id: str) -> None:
    """Set the active order pointer and refresh TTL."""
    _redis().set(_active_order_key(phone), order_id, ex=config.ACTIVE_ORDER_TTL_SECONDS)


def clear_active_order(phone: str) -> None:
    """Delete the active order pointer."""
    _redis().delete(_active_order_key(phone))


def get_pending_items(phone: str) -> list | None:
    """Return pending items list for a waiter phone, or None if unset/expired."""
    value = _redis().get(_pending_items_key(phone))
    return json.loads(value) if value else None


def set_pending_items(phone: str, items: list) -> None:
    """Store pending items as JSON and refresh TTL."""
    _redis().set(
        _pending_items_key(phone),
        json.dumps(items),
        ex=config.ACTIVE_ORDER_TTL_SECONDS,
    )


def clear_pending_items(phone: str) -> None:
    """Delete pending items for a waiter phone."""
    _redis().delete(_pending_items_key(phone))
