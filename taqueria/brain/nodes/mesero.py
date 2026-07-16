import functools
from typing import Literal

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field, field_validator

from taqueria.brain.llm import get_model
from taqueria.brain.state import MeseroState
from taqueria.db.context import (
    clear_active_order,
    clear_pending_items,
    get_active_order,
    get_pending_items,
    set_active_order,
    set_pending_items,
)
from taqueria.services.catalog import find_product, list_products
from taqueria.services.orders import (
    append_items,
    bill_lines,
    close_order,
    find_open_order,
    get_order,
    normalize_label,
    open_order,
    remove_item,
)

# ─── Helpers ─────────────────────────────────────────────────────────────────


def _catalog_text() -> str:
    """Format the product catalog for inclusion in LLM prompts."""
    products = list_products()
    lines = []
    for p in products:
        line = f"- id: {p['id']}, nombre: {p['name']}"
        if p.get("details"):
            line += f", descripción: {p['details']}"
        lines.append(line)
    return "\n".join(lines) if lines else "(catálogo vacío)"


def _resolve_order(phone: str, label: str | None) -> dict | None:
    """Return an open order by label, or by the waiter's active pointer if label is None."""
    if label:
        return find_open_order(normalize_label(label))
    active_id = get_active_order(phone)
    if not active_id:
        return None
    order = get_order(active_id)
    if order and order["status"] == "open":
        return order
    return None


def _resolve_products(items: list) -> tuple[list, list]:
    """Split extracted items into (item, product) pairs and unmatched requested names.

    An item is unmatched when the LLM returned no product_id or one that does
    not exist in the catalog (e.g. a hallucinated id).
    """
    resolved, unmatched = [], []
    for item in items:
        product = find_product(item["product_id"]) if item["product_id"] else None
        if product is None:
            unmatched.append(item["requested"])
        else:
            resolved.append((item, product))
    return resolved, unmatched


def _expand_items(resolved_items: list) -> list:
    """Expand (extracted item, catalog product) pairs by quantity into order item dicts."""
    result = []
    for item, product in resolved_items:
        entry = {
            "product_id": product["id"],
            "product_name": product["name"],
            "details": item.get("details"),
        }
        for _ in range(item["quantity"]):
            result.append(dict(entry))
    return result


def _open_or_append(phone: str, label: str, db_items: list) -> None:
    """Append items to the open order with this label, or create it, and point the waiter at it."""
    existing = find_open_order(label)
    if existing:
        append_items(existing["id"], db_items)
        order_id = existing["id"]
    else:
        order_id = open_order(label, phone, db_items)["id"]
    set_active_order(phone, order_id)


def _safe_act(fn):
    """Turn service ValueErrors (e.g. an order closed by a concurrent turn) into a reply."""

    @functools.wraps(fn)
    def wrapper(state: MeseroState) -> dict:
        try:
            return fn(state)
        except ValueError:
            return {"reply": "La orden cambió mientras procesaba tu mensaje. Inténtalo de nuevo."}

    return wrapper


# ─── Classify ────────────────────────────────────────────────────────────────

_CLASSIFY_SYSTEM = """Eres el asistente de un taquero. Clasifica el mensaje del mesero en una de estas categorías:
- "order": quiere capturar platillos, indicar la mesa de una orden, o continuar una orden en curso
- "remove_item": quiere quitar o eliminar un platillo de una comanda
- "bill": pide la cuenta de una mesa u orden
- "other": cualquier otro mensaje (saludo, pregunta general, etc.)

Responde solo con la categoría exacta."""


class _ClassifyResult(BaseModel):
    intent: Literal["order", "remove_item", "bill", "other"]


def classify(state: MeseroState) -> dict:
    """Classify the waiter's message intent using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ClassifyResult)
        .invoke([SystemMessage(content=_CLASSIFY_SYSTEM), HumanMessage(content=state["message"])])
    )
    return {"intent": result.intent}


# ─── Order branch ─────────────────────────────────────────────────────────────

_EXTRACT_ORDER_SYSTEM = """Eres un asistente para capturar pedidos en un taquero.
Tu tarea: extraer el pedido del mensaje del mesero y compararlo con el catálogo de productos.

Para cada producto mencionado:
- Busca el product_id en el catálogo (usa null si el nombre no coincide con ningún producto)
- Extrae detalles especiales en "details" (ej: "sin cebolla", "con todo")
- Registra la cantidad exacta (por defecto 1)

Para la clave del área (mesa, orden, etc.):
- Normaliza a minúsculas con dígitos: "Mesa Uno" → "mesa 1", "Mesa 2" → "mesa 2"
- Si no se menciona ninguna clave, devuelve null

Si el mensaje solo indica una mesa u orden sin platillos, devuelve items vacío y la clave en label."""


_NULL_STRINGS = frozenset({"null", "none", "ninguno", "ninguna", ""})


def _coerce_null(v: object) -> object:
    """Convert LLM-produced string 'null'/'none' to Python None."""
    if isinstance(v, str) and v.strip().lower() in _NULL_STRINGS:
        return None
    return v


class _ExtractedItem(BaseModel):
    product_id: str | None = Field(description="ID del catálogo, o None si no coincide")
    requested: str = Field(description="Nombre original del mesero")
    details: str | None = Field(description="Detalles especiales, o None si no hay")
    quantity: int = Field(description="Cantidad pedida", ge=1)

    @field_validator("product_id", "details", mode="before")
    @classmethod
    def coerce_null(cls, v: object) -> object:
        return _coerce_null(v)


class _ExtractOrderResult(BaseModel):
    label: str | None = Field(description="Clave de mesa u orden normalizada, o None si no se menciona")
    items: list[_ExtractedItem]

    @field_validator("label", mode="before")
    @classmethod
    def coerce_null(cls, v: object) -> object:
        return _coerce_null(v)


def extract_order(state: MeseroState) -> dict:
    """Extract order items and label from the waiter's message using the LLM."""
    human_content = f"Catálogo de productos:\n{_catalog_text()}\n\nMensaje del mesero: {state['message']}"
    result = (
        get_model()
        .with_structured_output(_ExtractOrderResult)
        .invoke([SystemMessage(content=_EXTRACT_ORDER_SYSTEM), HumanMessage(content=human_content)])
    )
    return {"extracted_order": result.model_dump()}


@_safe_act
def act_order(state: MeseroState) -> dict:
    """Create or update orders based on extracted data. Pure code node — no LLM."""
    data = state["extracted_order"]
    phone = state["chat_id"]
    label = data.get("label")

    # Case: unmatched products — refuse and do nothing
    resolved, unmatched = _resolve_products(data.get("items") or [])
    if unmatched:
        names = ", ".join(f'"{u}"' for u in unmatched)
        return {"reply": f"No encontré en el catálogo: {names}. Usa el nombre exacto del producto."}

    # Case: label + items
    if label and resolved:
        norm = normalize_label(label)
        db_items = _expand_items(resolved)
        _open_or_append(phone, norm, db_items)
        return {"reply": f"Listo, agregué {len(db_items)} platillo(s) a la orden '{norm}'."}

    # Case: items without label
    if resolved and not label:
        active_id = get_active_order(phone)
        db_items = _expand_items(resolved)
        if active_id:
            order = get_order(active_id)
            if order and order["status"] == "open":
                append_items(active_id, db_items)
                set_active_order(phone, active_id)
                return {"reply": f"Listo, agregué {len(db_items)} platillo(s) a la orden '{order['label']}'."}
        set_pending_items(phone, db_items)
        return {"reply": "Anotado. ¿Para qué mesa u orden es?"}

    # Case: label without items
    if label and not resolved:
        norm = normalize_label(label)
        pending = get_pending_items(phone)
        if pending:
            _open_or_append(phone, norm, pending)
            clear_pending_items(phone)
            return {"reply": f"Orden '{norm}' con {len(pending)} platillo(s) anotado(s)."}
        existing = find_open_order(norm)
        if existing:
            set_active_order(phone, existing["id"])
            return {"reply": f"Cambié a la orden '{norm}'."}
        return {"reply": f"No hay orden abierta con la clave '{norm}'. ¿Qué quieres ordenar?"}

    return {"reply": "No entendí el pedido. ¿Para qué mesa y qué platillos?"}


# ─── Remove-item branch ───────────────────────────────────────────────────────

_EXTRACT_REMOVAL_SYSTEM = """Eres un asistente para un taquero. Extrae la información para quitar un platillo de una comanda.

Identifica:
- El product_id del catálogo que se quiere quitar (null si no coincide)
- El nombre como lo mencionó el mesero
- La cantidad a quitar (por defecto 1)
- La clave de la mesa u orden (null si no se menciona). Consérvala completa,
  normalizada a minúsculas con dígitos: "de la Mesa Uno" → "mesa 1"."""


class _ExtractRemovalResult(BaseModel):
    label: str | None = Field(description="Clave de la orden, o None si no se menciona")
    product_id: str | None = Field(description="ID del producto a quitar, o None si no coincide")
    requested: str = Field(description="Nombre del producto según el mesero")
    quantity: int = Field(description="Cantidad a quitar", ge=1)

    @field_validator("label", "product_id", mode="before")
    @classmethod
    def coerce_null(cls, v: object) -> object:
        return _coerce_null(v)


def extract_removal(state: MeseroState) -> dict:
    """Extract removal details from the waiter's message using the LLM."""
    human_content = f"Catálogo:\n{_catalog_text()}\n\nMensaje: {state['message']}"
    result = (
        get_model()
        .with_structured_output(_ExtractRemovalResult)
        .invoke([SystemMessage(content=_EXTRACT_REMOVAL_SYSTEM), HumanMessage(content=human_content)])
    )
    return {"extracted_removal": result.model_dump()}


@_safe_act
def act_removal(state: MeseroState) -> dict:
    """Remove items from an open order. Pure code node — no LLM."""
    data = state["extracted_removal"]
    phone = state["chat_id"]

    if data["product_id"] is None:
        return {"reply": f"No encontré '{data['requested']}' en el catálogo."}

    order = _resolve_order(phone, data.get("label"))
    if not order:
        label_msg = f"'{normalize_label(data['label'])}'" if data.get("label") else "activa"
        return {"reply": f"No hay ninguna orden abierta {label_msg}."}

    removed = remove_item(order["id"], data["product_id"], data.get("quantity", 1))
    if removed == 0:
        return {"reply": f"No había '{data['requested']}' en la orden '{order['label']}'."}
    return {"reply": f"Quité {removed} × '{data['requested']}' de la orden '{order['label']}'."}


# ─── Bill branch ──────────────────────────────────────────────────────────────

_EXTRACT_BILL_SYSTEM = """Eres un asistente para un taquero. Identifica la clave de la mesa u orden para la que el mesero pide la cuenta.
Normaliza a minúsculas con dígitos (ej: "Mesa 1" → "mesa 1").
Si no se menciona ninguna clave específica, devuelve null."""


class _ExtractBillResult(BaseModel):
    label: str | None = Field(description="Clave de la orden, o None si no se menciona")

    @field_validator("label", mode="before")
    @classmethod
    def coerce_null(cls, v: object) -> object:
        return _coerce_null(v)


def extract_bill(state: MeseroState) -> dict:
    """Extract the bill label from the waiter's message using the LLM."""
    result = (
        get_model()
        .with_structured_output(_ExtractBillResult)
        .invoke([SystemMessage(content=_EXTRACT_BILL_SYSTEM), HumanMessage(content=f"Mensaje: {state['message']}")])
    )
    return {"extracted_bill": result.model_dump()}


@_safe_act
def act_bill(state: MeseroState) -> dict:
    """Close the order and return the bill breakdown. Pure code node — no LLM."""
    data = state["extracted_bill"]
    phone = state["chat_id"]
    label = data.get("label")

    order = _resolve_order(phone, label)
    if not order:
        label_str = f"'{normalize_label(label)}'" if label else "activa"
        return {"reply": f"No hay ninguna orden abierta {label_str}."}

    if not order["items"]:
        return {"reply": f"La orden '{order['label']}' no tiene platillos capturados. No se cerró."}

    lines = bill_lines(order)
    total = len(order["items"])
    close_order(order["id"])

    active_id = get_active_order(phone)
    if active_id == order["id"]:
        clear_active_order(phone)

    bill_text = "\n".join(lines)
    return {"reply": f"Cuenta de la orden '{order['label']}':\n{bill_text}\nTotal: {total} platillo(s)."}


# ─── Other ────────────────────────────────────────────────────────────────────


def act_other(state: MeseroState) -> dict:
    """Return a static clarification reply for unrecognized messages."""
    return {"reply": "No entendí tu mensaje. Puedes decirme qué pedir, qué quitar o pedir la cuenta de una orden."}
