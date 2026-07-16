from langgraph.graph import END, START, StateGraph

from taqueria.brain.nodes.admin import (
    act_add_product,
    act_add_waiter,
    act_other,
    act_remove_waiter,
    classify,
    extract_add_product,
    extract_add_waiter,
    extract_remove_waiter,
)
from taqueria.brain.state import AdminState


def _route_intent(state: AdminState) -> str:
    """Route the graph based on the classified intent."""
    intent = state["intent"]
    if intent == "add_waiter":
        return "extract_add_waiter"
    if intent == "remove_waiter":
        return "extract_remove_waiter"
    if intent == "add_product":
        return "extract_add_product"
    return "act_other"


def _build() -> object:
    g = StateGraph(AdminState)
    g.add_node("classify", classify)
    g.add_node("extract_add_waiter", extract_add_waiter)
    g.add_node("act_add_waiter", act_add_waiter)
    g.add_node("extract_remove_waiter", extract_remove_waiter)
    g.add_node("act_remove_waiter", act_remove_waiter)
    g.add_node("extract_add_product", extract_add_product)
    g.add_node("act_add_product", act_add_product)
    g.add_node("act_other", act_other)

    g.add_edge(START, "classify")
    g.add_conditional_edges("classify", _route_intent)
    g.add_edge("extract_add_waiter", "act_add_waiter")
    g.add_edge("extract_remove_waiter", "act_remove_waiter")
    g.add_edge("extract_add_product", "act_add_product")
    g.add_edge("act_add_waiter", END)
    g.add_edge("act_remove_waiter", END)
    g.add_edge("act_add_product", END)
    g.add_edge("act_other", END)
    return g.compile()


admin_graph = _build()
