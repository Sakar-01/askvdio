"""No-login demo on the pre-indexed sample collection (is_demo = true)."""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from app import db
from app.config import get_settings
from app.limiter import limiter
from app.rag.streaming import sse_answer
from app.rag.summarize import get_cached
from app.routers.collections import collection_detail

router = APIRouter(prefix="/demo", tags=["demo"])


class DemoAskIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    video_id: str | None = None


async def _demo_collection() -> dict:
    row = await db.fetch_one(
        "select * from collections where is_demo and status in ('ready', 'partial') order by created_at limit 1"
    )
    if row is None:
        raise HTTPException(404, "The demo playlist isn't set up yet.")
    return row


@router.get("")
async def demo_collection():
    return await collection_detail(await _demo_collection())


@router.get("/videos/{video_id}/summary")
async def demo_summary(video_id: str):
    """Only cached summaries are served on the demo (pre-generate them with the seed script)."""
    demo = await _demo_collection()
    video = await db.fetch_one(
        "select id from videos where id = %s and collection_id = %s", (video_id, demo["id"])
    )
    summary = await get_cached(video_id) if video else None
    if summary is None:
        raise HTTPException(404, "No summary for this video in the demo.")
    return {"cached": True, "summary": summary}


@router.post("/ask")
@limiter.limit(get_settings().demo_rate_limit)
async def demo_ask(request: Request, body: DemoAskIn):
    demo = await _demo_collection()
    return sse_answer(
        request,
        collection_id=str(demo["id"]),
        question=body.question,
        history=[],
        selected_video_id=body.video_id,
        chat_id=None,
        user_id=None,
    )
