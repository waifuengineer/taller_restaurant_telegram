from taqueria import config
from taqueria.db.rethink import save_turn
from taqueria.services.catalog import is_waiter, normalize_phone

_REJECTION = "Este número no está dado de alta. Pídele al admin que te registre."

_MESERO_INITIAL: dict = {
    "intent": None,
    "extracted_order": None,
    "extracted_removal": None,
    "extracted_bill": None,
    "reply": None,
}

_ADMIN_INITIAL: dict = {
    "intent": None,
    "extracted_waiter": None,
    "extracted_product": None,
    "reply": None,
}


def handle_message(chat_id: str, text: str) -> str:
    """Route a message to the correct graph and return the Spanish reply.

    chat_id is a raw phone string; it is normalized before role resolution.
    """
    phone = normalize_phone(chat_id)
    is_admin = phone == normalize_phone(config.admin_phone())

    if not is_admin and not is_waiter(phone):
        return _REJECTION

    role = "admin" if is_admin else "mesero"
    initial_state, final_state = _invoke(role, phone, text)
    reply = final_state.get("reply") or ""

    save_turn(
        chat_id=phone,
        message=text,
        role=role,
        initial_state=initial_state,
        final_state=dict(final_state),
        reply=reply,
    )
    return reply


def _invoke(role: str, phone: str, text: str) -> tuple[dict, dict]:
    """Build the initial state and invoke the correct graph."""
    if role == "admin":
        from taqueria.brain.admin_graph import admin_graph

        state = {"chat_id": phone, "message": text, **_ADMIN_INITIAL}
        return state, admin_graph.invoke(state)

    from taqueria.brain.mesero_graph import mesero_graph

    state = {"chat_id": phone, "message": text, **_MESERO_INITIAL}
    return state, mesero_graph.invoke(state)
