"""Run the query graph and stream its events to the browser as SSE.

Events: meta, status, token, reset, final, error."""

import asyncio
import json
import logging
import time

from fastapi import Request
from psycopg.types.json import Jsonb
from sse_starlette.sse import EventSourceResponse

from app import db
from app.rag.graph import answer_question
from app.rag.llm import LLMNotConfigured
from app.services import limits

log = logging.getLogger("ask")

_FRIENDLY_ERROR = "Something went wrong while answering. Please try again."


def _error_message(exc: Exception) -> str:
    name = type(exc).__name__
    if isinstance(exc, LLMNotConfigured):
        return "The AI service isn't configured on the server."
    if "RateLimit" in name or "429" in str(exc):
        return "We're busy right now (AI rate limit). Try again in a minute."
    return _FRIENDLY_ERROR


async def ready_videos(collection_id: str) -> list[dict]:
    return await db.fetch_all(
        """select id, position, title, youtube_video_id, duration_s, status
           from videos where collection_id = %s order by position""",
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
    user_id: str | None,
) -> EventSourceResponse:
    async def events():
        started = time.perf_counter()
        queue: asyncio.Queue = asyncio.Queue()

        async def emit(event: str, data: dict) -> None:
            await queue.put((event, data))

        async def run() -> None:
            try:
                videos = await ready_videos(collection_id)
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
                log.exception("answer failed")
                await queue.put(("__error__", exc))

        task = asyncio.create_task(run())
        first_token_ms = None
        try:
            yield {"event": "meta", "data": json.dumps({"chat_id": chat_id})}
            while True:
                event, data = await queue.get()
                if event == "__error__":
                    if user_id:
                        await limits.refund(user_id, "questions")
                    yield {"event": "error", "data": json.dumps({"message": _error_message(data)})}
                    return
                if event == "__result__":
                    latency = int((time.perf_counter() - started) * 1000)
                    payload = {
                        "answer": data.get("answer", ""),
                        "citations": data.get("citations", []),
                        "sources": data.get("sources", []),
                        "not_covered": bool(data.get("not_covered")),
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
