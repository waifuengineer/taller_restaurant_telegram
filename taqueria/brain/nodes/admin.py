from typing import Literal

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field, field_validator

from taqueria.brain.llm import get_model
from taqueria.brain.state import AdminState
from taqueria.services.catalog import add_product, add_waiter, normalize_phone, remove_waiter

# ─── Classify ────────────────────────────────────────────────────────────────

_CLASSIFY_SYSTEM = """Eres el asistente del administrador de un taquero. Clasifica el mensaje en una de estas categorías:
- "add_waiter": quiere dar de alta a un mesero
- "remove_waiter": quiere dar de baja a un mesero
- "add_product": quiere agregar un producto al menú
- "other": cualquier otro mensaje

Responde solo con la categoría exacta."""


class _ClassifyResult(BaseModel):
    intent: Literal["add_waiter", "remove_waiter", "add_product", "other"]


def classify(state: AdminState) -> dict:
    """Classify the admin's message intent using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ClassifyResult)
        .invoke([SystemMessage(content=_CLASSIFY_SYSTEM), HumanMessage(content=state["message"])])
    )
    return {"intent": result.intent}


# ─── Waiter branches ─────────────────────────────────────────────────────────

_EXTRACT_ADD_WAITER_SYSTEM = """Extrae el número de teléfono del mesero que el administrador quiere dar de alta.
Devuelve el número exactamente como aparece en el mensaje (con el signo + si lo tiene)."""

_EXTRACT_REMOVE_WAITER_SYSTEM = """Extrae el número de teléfono del mesero que el administrador quiere dar de baja.
Devuelve el número exactamente como aparece en el mensaje (con el signo + si lo tiene)."""


class _ExtractWaiterResult(BaseModel):
    phone: str = Field(description="Número de teléfono del mesero")


def extract_add_waiter(state: AdminState) -> dict:
    """Extract waiter phone for registration using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ExtractWaiterResult)
        .invoke([SystemMessage(content=_EXTRACT_ADD_WAITER_SYSTEM), HumanMessage(content=state["message"])])
    )
    return {"extracted_waiter": result.model_dump()}


def act_add_waiter(state: AdminState) -> dict:
    """Register a new waiter. Pure code node — no LLM."""
    phone = normalize_phone(state["extracted_waiter"]["phone"])
    try:
        add_waiter(phone)
        return {"reply": f"Mesero {phone} dado de alta correctamente."}
    except ValueError:
        return {"reply": f"El mesero {phone} ya está registrado."}


def extract_remove_waiter(state: AdminState) -> dict:
    """Extract waiter phone for removal using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ExtractWaiterResult)
        .invoke([SystemMessage(content=_EXTRACT_REMOVE_WAITER_SYSTEM), HumanMessage(content=state["message"])])
    )
    return {"extracted_waiter": result.model_dump()}


def act_remove_waiter(state: AdminState) -> dict:
    """Remove a registered waiter. Pure code node — no LLM."""
    phone = normalize_phone(state["extracted_waiter"]["phone"])
    removed = remove_waiter(phone)
    if removed:
        return {"reply": f"Mesero {phone} dado de baja."}
    return {"reply": f"No encontré al mesero {phone}."}


# ─── Product branch ───────────────────────────────────────────────────────────

_EXTRACT_ADD_PRODUCT_SYSTEM = """Extrae el nombre del producto y sus detalles opcionales del mensaje del administrador.
El nombre es obligatorio. Los detalles son una descripción adicional y deben ser null si no se mencionan."""


_NULL_STRINGS = frozenset({"null", "none", "ninguno", "ninguna", ""})


def _coerce_null(v: object) -> object:
    """Convert LLM-produced string 'null'/'none' to Python None."""
    if isinstance(v, str) and v.strip().lower() in _NULL_STRINGS:
        return None
    return v


class _ExtractProductResult(BaseModel):
    name: str = Field(description="Nombre del producto")
    details: str | None = Field(description="Descripción adicional, o None si no se menciona")

    @field_validator("details", mode="before")
    @classmethod
    def coerce_null(cls, v: object) -> object:
        return _coerce_null(v)


def extract_add_product(state: AdminState) -> dict:
    """Extract product info from admin's message using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ExtractProductResult)
        .invoke([SystemMessage(content=_EXTRACT_ADD_PRODUCT_SYSTEM), HumanMessage(content=state["message"])])
    )
    return {"extracted_product": result.model_dump()}


def act_add_product(state: AdminState) -> dict:
    """Add a new product to the catalog. Pure code node — no LLM."""
    data = state["extracted_product"]
    try:
        product = add_product(data["name"], data.get("details"))
        return {"reply": f"Producto '{product['name']}' agregado al menú."}
    except ValueError:
        name = data["name"].strip().lower()
        return {"reply": f"El producto '{name}' ya está en el menú."}


# ─── Other ────────────────────────────────────────────────────────────────────


def act_other(state: AdminState) -> dict:
    """Return a static clarification reply for unrecognized admin messages."""
    return {"reply": "No entendí tu mensaje. Puedes dar de alta meseros, dar de baja meseros o agregar productos al menú."}
