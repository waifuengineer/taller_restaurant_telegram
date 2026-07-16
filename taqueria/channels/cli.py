"""CLI channel for the taquería brain.

Usage:
    # Single-shot
    ./venv/bin/python -m taqueria.channels.cli --chat +5210000000001 hola

    # REPL
    ./venv/bin/python -m taqueria.channels.cli --chat +5210000000001
"""

import argparse

from taqueria.brain import handle_message


def _repl(chat_id: str) -> None:
    """Run an interactive REPL until EOF, 'salir' or 'exit'."""
    while True:
        try:
            text = input("> ").strip()
        except EOFError:
            break
        if text.lower() in ("salir", "exit"):
            break
        if not text:
            continue
        print(handle_message(chat_id, text))


def main() -> None:
    parser = argparse.ArgumentParser(description="CLI channel for the taquería brain.")
    parser.add_argument("--chat", required=True, help="Chat ID (phone number)")
    parser.add_argument("message", nargs="*", help="Message to send (omit for REPL)")
    args = parser.parse_args()

    if args.message:
        print(handle_message(args.chat, " ".join(args.message)))
    else:
        _repl(args.chat)


if __name__ == "__main__":
    main()
