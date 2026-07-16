import os

RETHINKDB_HOST: str = os.environ.get("RETHINKDB_HOST", "localhost")
RETHINKDB_PORT: int = int(os.environ.get("RETHINKDB_PORT", "28015"))
RETHINKDB_DB: str = os.environ.get("RETHINKDB_DB", "taqueria")
REDIS_URL: str = os.environ.get("REDIS_URL", "redis://localhost:6381/0")
BRAIN_MODEL: str = os.environ.get("BRAIN_MODEL", "deepseek:deepseek-chat")
ACTIVE_ORDER_TTL_SECONDS: int = int(os.environ.get("ACTIVE_ORDER_TTL_SECONDS", "300"))


def admin_phone() -> str:
    """Return the admin phone number from env; raises RuntimeError if unset."""
    value = os.environ.get("ADMIN_PHONE")
    if not value:
        raise RuntimeError("ADMIN_PHONE env var is not set")
    return value
