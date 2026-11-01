"""Adding videos (from the extension or a pasted transcript) and video summaries."""

import asyncio
import json
import logging
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app import db
from app.auth import CurrentUser, get_current_user
from app.rag.llm import LLMNotConfigured
from app.rag.summarize import SummaryUnavailable, generate_summary, get_cached
from app.services import limits
from app.services.indexing import ACTIVE, VideoIn, import_video
from app.services.transcript_text import TranscriptError, normalize, parse_pasted
from app.services.youtube import YouTubeError, parse_youtube_url

router = APIRouter(prefix="/videos", tags=["videos"])
log = logging.getLogger("videos")

_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_PLAYLIST_ID = re.compile(r"^[A-Za-z0-9_-]{10,64}$")


class SegmentIn(BaseModel):
    start: float = Field(ge=0, le=100_000)
    text: str = Field(max_length=2000)


class ChapterIn(BaseModel):
    title: str = Field(max_length=200)
    start_s: int = Field(ge=0)


class PlaylistIn(BaseModel):
    id: str
    title: str | None = Field(None, max_length=300)

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not _PLAYLIST_ID.match(v):
            raise ValueError("invalid playlist id")
        return v


class ImportIn(BaseModel):
    video_id: str
    title: str | None = Field(None, max_length=300)
    channel: str | None = Field(None, max_length=200)
    duration_s: int | None = Field(None, ge=0)
    source: Literal["extension", "paste"] = "extension"
    segments: list[SegmentIn] = Field(max_length=20_000)
    description: str | None = Field(None, max_length=10_000)  # chapters are parsed from it
    chapters: list[ChapterIn] | None = Field(None, max_length=200)
    playlist: PlaylistIn | None = None

    @field_validator("video_id")
    @classmethod
    def _video_id(cls, v: str) -> str:
        v = v.strip()
        if not _VIDEO_ID.match(v):
            try:
                v = parse_youtube_url(v).id
            except YouTubeError as exc:
                raise ValueError(str(exc)) from exc
        if not _VIDEO_ID.match(v):
            raise ValueError("That doesn't look like a YouTube video link.")
        return v


@router.post("/import", status_code=201)
async def import_transcript(body: ImportIn, stream: bool = False, user: CurrentUser = Depends(get_current_user)):
    """Receive a timestamped transcript, check limits, chunk, embed and store it.

    stream=true answers with NDJSON lines while indexing: {"progress", "stage"} updates, then
    {"result": ...} or {"error": {"status", "code", "message"}}."""
    try:
        segments = normalize((s.start, s.text) for s in body.segments)
    except TranscriptError as exc:
        raise HTTPException(422, {"code": "too_long", "message": str(exc)}) from exc
    video = VideoIn(
        youtube_video_id=body.video_id,
        segments=segments,
        title=body.title,
        duration_s=body.duration_s,
        description=body.description,
        chapters=[c.model_dump() for c in body.chapters or []],
        source=body.source,
    )
    playlist = body.playlist
    args = (user.id, video, playlist.id if playlist else None, playlist.title if playlist else None)
    if stream:
        return StreamingResponse(
            _import_stream(user.id, args),
            media_type="application/x-ndjson",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
    result = await import_video(*args)
    return {**result, "usage": (await limits.get_usage(user.id))["used"]}


async def _import_stream(user_id: str, args: tuple):
    loop = asyncio.get_running_loop()
    updates: asyncio.Queue[tuple[float, str]] = asyncio.Queue()

    def on_progress(fraction: float, stage: str) -> None:  # called from embedding threads
        loop.call_soon_threadsafe(updates.put_nowait, (fraction, stage))

    # Not cancelled if the client goes away, so the video still finishes indexing.
    task = asyncio.create_task(import_video(*args, on_progress=on_progress))
    last = -1
    while not task.done():
        getter = asyncio.ensure_future(updates.get())
        await asyncio.wait({getter, task}, timeout=15, return_when=asyncio.FIRST_COMPLETED)
        if not getter.done():
            getter.cancel()
            if not task.done():
                yield _line({"progress": None, "stage": None})  # keep-alive
            continue
        fraction, stage = getter.result()
        percent = int(fraction * 100)
        if percent != last:
            last = percent
            yield _line({"progress": round(fraction, 3), "stage": stage})
    try:
        result = task.result()
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
        yield _line({"error": {"status": exc.status_code, "code": detail.get("code"), "message": detail.get("message")}})
        return
    except Exception:
        log.exception("import failed")
        yield _line({"error": {"status": 500, "code": "server_error", "message": "Indexing failed. Try again."}})
        return
    usage = (await limits.get_usage(user_id))["used"]
    yield _line({"result": {**result, "usage": usage}})


def _line(obj: dict) -> str:
    return json.dumps(jsonable_encoder(obj)) + "\n"  # results carry datetimes


class PasteIn(BaseModel):
    text: str = Field(min_length=1, max_length=1_000_000)


@router.post("/parse-transcript")
async def parse_transcript(body: PasteIn, user: CurrentUser = Depends(get_current_user)):
    """Turn text copied from YouTube's "Show transcript" panel into timestamped segments."""
    try:
        segments = parse_pasted(body.text)
    except TranscriptError as exc:
        raise HTTPException(422, {"code": "unparsed", "message": str(exc)}) from exc
    return {
        "segments": [{"start": s.start, "text": s.text} for s in segments],
        "count": len(segments),
        "duration_s": int(segments[-1].end),
    }


@router.get("/{video_id}/summary")
async def video_summary(video_id: str, generate: bool = True, user: CurrentUser = Depends(get_current_user)):
    """Cached summary, or generate one (counts as one AI answer). generate=false only checks the cache."""
    video = await db.fetch_one(
        f"""select v.id from videos v join collections c on c.id = v.collection_id
            where v.id = %s and c.user_id = %s and {ACTIVE}""",
        (video_id, user.id),
    )
    if video is None:
        raise HTTPException(404, "Video not found")
    cached = await get_cached(video_id)
    if cached:
        return {"cached": True, "summary": cached}
    if not generate:
        return {"cached": False, "summary": None}
    paused = await limits.take_ai_answer(user.id)
    if paused:
        raise HTTPException(429, {"code": "ai_paused", "message": f"{paused} Summaries return at midnight IST."})
    try:
        return {"cached": False, "summary": await generate_summary(video_id)}
    except SummaryUnavailable as exc:
        await limits.refund_ai_answer(user.id)
        raise HTTPException(409, str(exc)) from exc
    except LLMNotConfigured as exc:
        await limits.refund_ai_answer(user.id)
        raise HTTPException(503, "The AI service isn't configured on the server.") from exc
    except Exception as exc:
        await limits.refund_ai_answer(user.id)
        if "RateLimit" in type(exc).__name__:
            raise HTTPException(429, "We're busy right now. Try again in a minute.") from exc
        raise
