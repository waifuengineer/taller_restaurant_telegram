from taqueria.brain import handle_message

_UNREGISTERED = "+5210000000001"
_REJECTION = "Este número no está dado de alta. Pídele al admin que te registre."


def test_unregistered_number_returns_static_rejection():
    """Unregistered numbers get a fixed reply — no graph, no LLM."""
    reply = handle_message(_UNREGISTERED, "hola")
    assert reply == _REJECTION


def test_unregistered_number_any_message_still_rejects():
    """The short-circuit applies regardless of message content."""
    for text in ["dame 2 tacos", "mesa 1", "la cuenta", ""]:
        assert handle_message(_UNREGISTERED, text) == _REJECTION
