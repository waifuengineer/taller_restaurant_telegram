from langgraph.graph import END, START, StateGraph

from taqueria.brain.nodes.mesero import (
    act_bill,
    act_order,
    act_other,
    act_removal,
    classify,
    extract_bill,
    extract_order,
    extract_removal,
)
from taqueria.brain.state import MeseroState


def _route_intent(state: MeseroState) -> str:
    """Route the graph based on the classified intent."""
    intent = state["intent"]
    if intent == "order":
        return "extract_order"
    if intent == "remove_item":
        return "extract_removal"
    if intent == "bill":
        return "extract_bill"
    return "act_other"


def _build() -> object:
    g = StateGraph(MeseroState)
    g.add_node("classify", classify)
    g.add_node("extract_order", extract_order)
    g.add_node("act_order", act_order)
    g.add_node("extract_removal", extract_removal)
    g.add_node("act_removal", act_removal)
    g.add_node("extract_bill", extract_bill)
    g.add_node("act_bill", act_bill)
    g.add_node("act_other", act_other)

    g.add_edge(START, "classify")
    g.add_conditional_edges("classify", _route_intent)
    g.add_edge("extract_order", "act_order")
    g.add_edge("extract_removal", "act_removal")
    g.add_edge("extract_bill", "act_bill")
    g.add_edge("act_order", END)
    g.add_edge("act_removal", END)
    g.add_edge("act_bill", END)
    g.add_edge("act_other", END)
    return g.compile()


mesero_graph = _build()
