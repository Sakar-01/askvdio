"""Run the query graph and stream its events to the browser as SSE.

Events: meta, status, moments, token, reset, final, error.

When AI answers are paused (daily cap or Groq's own rate limit), the answer is
search-only: the final event carries matching moments and `search_only: true`."""

import asyncio
import json
import logging
import time

from fastapi import Request
from psycopg.types.json import Jsonb
from sse_starlette.sse import EventSourceResponse

from app import db
from app.rag.graph import answer_question, search_moments
from app.rag.llm import LLMNotConfigured
from app.services import limits

log = logging.getLogger("ask")

_FRIENDLY_ERROR = "Something went wrong while answering. Please try again."
_BUSY = "The free AI service is busy right now, so here are the matching moments instead."


def _is_rate_limit(exc: Exception) -> bool:
    return "RateLimit" in type(exc).__name__ or "429" in str(exc)


def _error_message(exc: Exception) -> str:
    if isinstance(exc, LLMNotConfigured):
        return "The AI service isn't configured on the server."
    return _FRIENDLY_ERROR


async def ready_videos(collection_id: str) -> list[dict]:
    return await db.fetch_all(
        """select id, position, title, youtube_video_id, duration_s, status
           from videos where collection_id = %s and status = 'ready' order by position""",
        (collection_id,),
    )


def sse_answer(
    request: Request,
    *,
    collection_id: str,
    question: str,
    history: list[dict],
    selected_video_id: str | None,
    chat_id: str | None,
    usage_key: str,
    paused_reason: str | None,
) -> EventSourceResponse:
    """paused_reason: set when no AI answer was reserved, so only search runs.
    Otherwise one AI answer is reserved under usage_key and refunded if no answer comes out."""

    async def events():
        started = time.perf_counter()
        queue: asyncio.Queue = asyncio.Queue()

        async def emit(event: str, data: dict) -> None:
            await queue.put((event, data))

        async def run() -> None:
            videos = await ready_videos(collection_id)
            if paused_reason:
                result = await search_moments(collection_id, question, videos)
                await queue.put(("__result__", {**result, "paused_reason": paused_reason}))
                return
            try:
                result = await answer_question(
                    collection_id,
                    question,
                    videos,
                    history=history,
                    selected_video_id=selected_video_id,
                    emit=emit,
                )
                await queue.put(("__result__", result))
            except Exception as exc:  # noqa: BLE001
                await limits.refund_ai_answer(usage_key)
                if not _is_rate_limit(exc):
                    raise
                log.warning("Groq rate limit; answering search-only")
                await emit("reset", {"reason": "rate_limited"})
                result = await search_moments(collection_id, question, videos)
                await queue.put(("__result__", {**result, "paused_reason": _BUSY}))

        async def guarded() -> None:
            try:
                await run()
            except Exception as exc:  # noqa: BLE001
                log.exception("answer failed")
                await queue.put(("__error__", exc))

        task = asyncio.create_task(guarded())
        first_token_ms = None
        try:
            yield {"event": "meta", "data": json.dumps({"chat_id": chat_id})}
            while True:
                event, data = await queue.get()
                if event == "__error__":
                    yield {"event": "error", "data": json.dumps({"message": _error_message(data)})}
                    return
                if event == "__result__":
                    latency = int((time.perf_counter() - started) * 1000)
                    search_only = bool(data.get("paused_reason"))
                    payload = {
                        "answer": data.get("answer", ""),
                        "citations": data.get("citations", []),
                        "sources": data.get("sources", []),
                        "not_covered": bool(data.get("not_covered")),
                        "search_only": search_only,
                        "paused_reason": data.get("paused_reason"),
                        "resets_at": limits.resets_at().isoformat() if search_only else None,
                        "latency_ms": latency,
                        "first_token_ms": first_token_ms,
                        "message_id": None,
                    }
                    if chat_id:
                        row = await db.fetch_one(
                            """insert into messages (chat_id, role, content, citations, sources, not_covered,
                                                     latency_ms, tokens)
                               values (%s, 'assistant', %s, %s, %s, %s, %s, %s) returning id""",
                            (
                                chat_id,
                                payload["answer"],
                                Jsonb(payload["citations"]),
                                Jsonb(payload["sources"]),
                                payload["not_covered"],
                                latency,
                                data.get("tokens", 0),
                            ),
                        )
                        payload["message_id"] = str(row["id"])
                    yield {"event": "final", "data": json.dumps(payload, default=str)}
                    return
                if event == "token" and first_token_ms is None:
                    first_token_ms = int((time.perf_counter() - started) * 1000)
                yield {"event": event, "data": json.dumps(data)}
                if await request.is_disconnected():
                    return
        finally:
            if not task.done():
                task.cancel()

    return EventSourceResponse(events(), ping=15)
