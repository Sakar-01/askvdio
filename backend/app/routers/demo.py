"""No-login demo library: a few playlists indexed in advance (is_demo = true).

Guests get a few AI answers a day per IP; signed-in visitors use their own daily
answers. Past the limit, questions get search-only results."""

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app import db
from app.auth import CurrentUser, get_optional_user
from app.config import get_settings
from app.limiter import client_ip, limiter
from app.rag.streaming import sse_answer
from app.rag.summarize import get_cached
from app.routers.collections import collection_detail
from app.services import limits

router = APIRouter(prefix="/demo", tags=["demo"])


class DemoAskIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    video_id: str | None = None


async def _demo_collection(collection_id: str) -> dict:
    row = await db.fetch_one("select * from collections where id = %s and is_demo", (collection_id,))
    if row is None:
        raise HTTPException(404, "That demo playlist doesn't exist.")
    return row


@router.get("")
async def demo_library():
    return await db.fetch_all(
        """select id, title, thumbnail_url, source_url, video_count, total_seconds, example_questions
           from collections where is_demo and video_count > 0 order by created_at"""
    )


@router.get("/videos/{video_id}/summary")
async def demo_summary(video_id: str):
    """Only cached summaries are served on the demo (pre-generate them with the seed script)."""
    video = await db.fetch_one(
        "select v.id from videos v join collections c on c.id = v.collection_id where v.id = %s and c.is_demo",
        (video_id,),
    )
    summary = await get_cached(video_id) if video else None
    if summary is None:
        raise HTTPException(404, "No summary for this video in the demo.")
    return {"cached": True, "summary": summary}


@router.get("/{collection_id}")
async def demo_collection(collection_id: str):
    return await collection_detail(await _demo_collection(collection_id))


@router.post("/{collection_id}/ask")
@limiter.limit(get_settings().demo_rate_limit)
async def demo_ask(
    request: Request, collection_id: str, body: DemoAskIn, user: CurrentUser | None = Depends(get_optional_user)
):
    demo = await _demo_collection(collection_id)
    key = user.id if user else limits.guest_key(client_ip(request))
    paused_reason = await limits.take_ai_answer(key, guest=user is None)
    return sse_answer(
        request,
        collection_id=str(demo["id"]),
        question=body.question,
        history=[],
        selected_video_id=body.video_id,
        chat_id=None,
        usage_key=key,
        paused_reason=paused_reason,
    )


@router.get("/usage/today")
async def guest_usage(request: Request, user: CurrentUser | None = Depends(get_optional_user)):
    """AI answers left today for this visitor (guest by IP, or the signed-in user)."""
    settings = get_settings()
    key = user.id if user else limits.guest_key(client_ip(request))
    row = await db.fetch_one(
        "select ai_answers from usage where user_or_ip = %s and day = %s", (key, limits.today())
    )
    limit = settings.user_ai_answers_per_day if user else settings.guest_ai_answers_per_day
    return {
        "ai_answers": row["ai_answers"] if row else 0,
        "limit": limit,
        "ai_paused": not await limits.global_ai_available(),
        "resets_at": limits.resets_at().isoformat(),
    }
