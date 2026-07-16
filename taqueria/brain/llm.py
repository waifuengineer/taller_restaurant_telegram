import functools

from langchain.chat_models import init_chat_model

from taqueria import config


@functools.lru_cache(maxsize=1)
def get_model():
    """Return the cached LLM instance configured for the brain."""
    return init_chat_model(config.BRAIN_MODEL, temperature=0)
