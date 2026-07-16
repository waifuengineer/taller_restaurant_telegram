import pytest

from taqueria.services.catalog import (
    add_product,
    add_waiter,
    find_product,
    is_waiter,
    normalize_phone,
    remove_waiter,
)


# ─── Products ────────────────────────────────────────────────────────────────


def test_add_product_happy_path():
    product = add_product("Taco de Asada")
    assert product["name"] == "taco de asada"
    assert product["id"] is not None
    assert product["created_at"] > 0


def test_add_product_duplicate_raises():
    add_product("Taco de Asada")
    with pytest.raises(ValueError, match="already exists"):
        add_product("Taco de Asada")


def test_add_product_case_insensitive_duplicate():
    add_product("Taco de Asada")
    with pytest.raises(ValueError):
        add_product("TACO DE ASADA")


def test_add_product_with_details():
    product = add_product("Quesadilla", details="con queso Oaxaca")
    assert product["details"] == "con queso Oaxaca"


def test_find_product_returns_product():
    created = add_product("Quesadilla")
    found = find_product(created["id"])
    assert found is not None
    assert found["name"] == "quesadilla"
    assert found["id"] == created["id"]


def test_find_product_not_found():
    result = find_product("nonexistent-id-does-not-exist")
    assert result is None


# ─── Phone normalization ──────────────────────────────────────────────────────


def test_normalize_phone_with_country_code():
    # +52 (2) + 1 (1) + 555 (3) + 000 (3) + 1111 (4) = 13 digits -> +5215550001111
    assert normalize_phone("+52 1 555-000-1111") == "+5215550001111"


def test_normalize_phone_digits_only():
    assert normalize_phone("5551234567") == "5551234567"


def test_normalize_phone_no_spaces_or_dashes():
    assert normalize_phone("+521234567890") == "+521234567890"


def test_normalize_phone_strips_whitespace():
    assert normalize_phone("  +52 1 555-000  ") == "+521555000"


# ─── Waiters ──────────────────────────────────────────────────────────────────


def test_add_waiter_and_is_waiter():
    add_waiter("+521234567890")
    assert is_waiter("+521234567890") is True


def test_is_waiter_not_registered():
    assert is_waiter("+529999999999") is False


def test_remove_waiter_returns_true():
    add_waiter("+521234567890")
    result = remove_waiter("+521234567890")
    assert result is True


def test_remove_waiter_removes_record():
    add_waiter("+521234567890")
    remove_waiter("+521234567890")
    assert is_waiter("+521234567890") is False


def test_remove_waiter_absent_returns_false():
    result = remove_waiter("+520000000000")
    assert result is False


def test_add_waiter_duplicate_raises():
    add_waiter("+521234567890")
    with pytest.raises(ValueError, match="already registered"):
        add_waiter("+521234567890")
