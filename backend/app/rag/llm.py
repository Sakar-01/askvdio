import json
import re
from functools import lru_cache

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import BaseMessage
from langchain_groq import ChatGroq

from app.config import get_settings


class LLMNotConfigured(RuntimeError):
    pass


def _make(model: str, temperature: float, json_mode: bool = False) -> BaseChatModel:
    settings = get_settings()
    if not settings.groq_api_key:
        raise LLMNotConfigured("GROQ_API_KEY is not set")
    kwargs = {"response_format": {"type": "json_object"}} if json_mode else {}
    return ChatGroq(
        model=model,
        api_key=settings.groq_api_key,
        temperature=temperature,
        max_retries=3,
        timeout=60,
        model_kwargs=kwargs,
    )


@lru_cache
def answer_llm() -> BaseChatModel:
    """Larger model for answers and summary reduce."""
    return _make(get_settings().groq_answer_model, 0.2)


@lru_cache
def router_llm() -> BaseChatModel:
    """Small fast model for routing, grading and query rewriting (JSON output)."""
    return _make(get_settings().groq_router_model, 0.0, json_mode=True)


@lru_cache
def map_llm() -> BaseChatModel:
    """Small model for per-chapter summary 'map' calls (cheap on tokens)."""
    return _make(get_settings().groq_router_model, 0.2, json_mode=True)


def parse_json(text: str) -> dict:
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, re.S)
        if m:
            try:
                return json.loads(m.group(0))
            except json.JSONDecodeError:
                pass
    return {}


async def ajson(llm: BaseChatModel, messages: list[BaseMessage]) -> dict:
    result = await llm.ainvoke(messages)
    return parse_json(str(result.content))


def token_usage(message) -> int:
    meta = getattr(message, "usage_metadata", None) or {}
    return int(meta.get("total_tokens", 0))
