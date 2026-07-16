from typing import TypedDict


class MeseroState(TypedDict):
    chat_id: str
    message: str
    intent: str | None
    extracted_order: dict | None
    extracted_removal: dict | None
    extracted_bill: dict | None
    reply: str | None


class AdminState(TypedDict):
    chat_id: str
    message: str
    intent: str | None
    extracted_waiter: dict | None
    extracted_product: dict | None
    reply: str | None
