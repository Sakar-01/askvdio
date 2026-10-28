from fastapi import APIRouter, Depends, HTTPException, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from app import db
from app.auth import CurrentUser, get_current_user, get_writable_user
from app.rag.streaming import sse_answer
from app.services import limits
from app.services.transcripts import BLOCKED_REASON
from app.services.youtube import YouTubeError, fetch_collection_meta
from app.worker import enqueue

router = APIRouter(prefix="/collections", tags=["collections"])


class UrlIn(BaseModel):
    url: str = Field(min_length=5, max_length=500)


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    chat_id: str | None = None
    video_id: str | None = None  # currently selected video (for "summarize this")


async def get_owned_collection(collection_id: str, user_id: str) -> dict:
    row = await db.fetch_one(
        "select * from collections where id = %s and user_id = %s", (collection_id, user_id)
    )
    if row is None:
        raise HTTPException(404, "Collection not found")
    return row


async def _meta_or_400(url: str):
    try:
        return await fetch_collection_meta(url)
    except YouTubeError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/preview")
async def preview(body: UrlIn, user: CurrentUser = Depends(get_writable_user)):
    meta = await _meta_or_400(body.url)
    limit_error = None
    try:
        await limits.check_new_collection(user.id, meta.total_seconds)
    except limits.LimitExceeded as exc:
        limit_error = exc.detail
    skipped = [v for v in meta.videos if v.skip_reason]
    return {
        "kind": meta.kind,
        "title": meta.title,
        "thumbnail_url": meta.thumbnail_url,
        "video_count": len(meta.videos),
        "skipped_count": len(skipped),
        "total_seconds": meta.total_seconds,
        "videos": [
            {"title": v.title, "duration_s": v.duration_s, "thumbnail_url": v.thumbnail_url, "skip_reason": v.skip_reason}
            for v in meta.videos[:100]
        ],
        "limit_error": limit_error,
    }


@router.post("", status_code=201)
async def create(body: UrlIn, user: CurrentUser = Depends(get_writable_user)):
    meta = await _meta_or_400(body.url)
    await limits.check_new_collection(user.id, meta.total_seconds)
    if meta.youtube_playlist_id:
        dup = await db.fetch_one(
            "select id from collections where user_id = %s and youtube_playlist_id = %s",
            (user.id, meta.youtube_playlist_id),
        )
        if dup:
            raise HTTPException(409, {"message": "You've already added this playlist.", "id": str(dup["id"])})

    async with db.connection() as conn:
        async with conn.transaction():
            cur = await conn.execute(
                """insert into collections
                     (user_id, youtube_playlist_id, source_url, title, thumbnail_url, video_count, total_seconds)
                   values (%s, %s, %s, %s, %s, %s, %s) returning *""",
                (
                    user.id,
                    meta.youtube_playlist_id,
                    body.url,
                    meta.title,
                    meta.thumbnail_url,
                    len(meta.videos),
                    meta.total_seconds,
                ),
            )
            collection = await cur.fetchone()
            async with conn.cursor() as c:
                await c.executemany(
                    """insert into videos (collection_id, youtube_video_id, title, thumbnail_url, position,
                                           duration_s, chapters, status, skip_reason)
                       values (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                    [
                        (
                            collection["id"],
                            v.youtube_video_id,
                            v.title,
                            v.thumbnail_url,
                            i,
                            v.duration_s,
                            Jsonb([{"title": ch.title, "start_s": ch.start_s} for ch in v.chapters]),
                            "skipped" if v.skip_reason else "pending",
                            v.skip_reason,
                        )
                        for i, v in enumerate(meta.videos, start=1)
                    ],
                )
    await enqueue(str(collection["id"]))
    await db.execute(
        """insert into usage (user_id, month, video_seconds) values (%s, %s, %s)
           on conflict (user_id, month) do update set video_seconds = usage.video_seconds + excluded.video_seconds""",
        (user.id, limits.month_start(), meta.total_seconds),
    )
    return collection


@router.get("")
async def list_collections(user: CurrentUser = Depends(get_current_user)):
    return await db.fetch_all(
        """select c.*,
                  (select count(*) from videos v where v.collection_id = c.id and v.status = 'ready')::int as ready_count,
                  (select row_to_json(j) from (
                     select stage, progress, detail, error from jobs where collection_id = c.id
                     order by created_at desc limit 1) j) as job
           from collections c where c.user_id = %s order by c.created_at desc""",
        (user.id,),
    )


async def collection_detail(collection: dict) -> dict:
    videos = await db.fetch_all(
        """select id, youtube_video_id, title, thumbnail_url, position, duration_s, chapters, status, skip_reason
           from videos where collection_id = %s order by position""",
        (collection["id"],),
    )
    job = await db.fetch_one(
        """select id, status, stage, progress, detail, error, updated_at from jobs
           where collection_id = %s order by created_at desc limit 1""",
        (collection["id"],),
    )
    blocked = any(v["status"] == "failed" and v["skip_reason"] == BLOCKED_REASON for v in videos)
    return {**collection, "videos": videos, "job": job, "youtube_blocked": blocked}


@router.get("/{collection_id}")
async def get_collection(collection_id: str, user: CurrentUser = Depends(get_current_user)):
    return await collection_detail(await get_owned_collection(collection_id, user.id))


@router.delete("/{collection_id}", status_code=204)
async def delete_collection(collection_id: str, user: CurrentUser = Depends(get_writable_user)):
    await get_owned_collection(collection_id, user.id)
    await db.execute("delete from collections where id = %s", (collection_id,))


@router.post("/{collection_id}/retry", status_code=202)
async def retry_indexing(collection_id: str, user: CurrentUser = Depends(get_writable_user)):
    """Re-queue videos that failed (e.g. YouTube temporarily blocked captions)."""
    await get_owned_collection(collection_id, user.id)
    await db.execute(
        "update videos set status = 'pending', skip_reason = null where collection_id = %s and status = 'failed'",
        (collection_id,),
    )
    await db.execute("update collections set status = 'queued' where id = %s", (collection_id,))
    return {"job_id": await enqueue(collection_id)}


@router.get("/{collection_id}/chats")
async def list_chats(collection_id: str, user: CurrentUser = Depends(get_current_user)):
    await get_owned_collection(collection_id, user.id)
    return await db.fetch_all(
        "select id, title, created_at from chats where collection_id = %s and user_id = %s order by created_at desc",
        (collection_id, user.id),
    )


@router.post("/{collection_id}/ask")
async def ask(collection_id: str, body: AskIn, request: Request, user: CurrentUser = Depends(get_current_user)):
    collection = await get_owned_collection(collection_id, user.id)
    if collection["status"] in ("queued", "failed") or (
        collection["status"] == "indexing"
        and not await db.fetch_one(
            "select 1 from videos where collection_id = %s and status = 'ready' limit 1", (collection_id,)
        )
    ):
        raise HTTPException(409, "This collection isn't ready yet. Wait for indexing to finish.")

    if body.chat_id:
        chat = await db.fetch_one(
            "select id from chats where id = %s and user_id = %s and collection_id = %s",
            (body.chat_id, user.id, collection_id),
        )
        if chat is None:
            raise HTTPException(404, "Chat not found")
        chat_id = str(chat["id"])
    else:
        chat = await db.fetch_one(
            "insert into chats (user_id, collection_id, title) values (%s, %s, %s) returning id",
            (user.id, collection_id, body.question[:80]),
        )
        chat_id = str(chat["id"])

    await limits.check_and_count(user.id, "questions")
    history = await db.fetch_all(
        "select role, content from messages where chat_id = %s order by created_at desc limit 6", (chat_id,)
    )
    await db.execute(
        "insert into messages (chat_id, role, content) values (%s, 'user', %s)", (chat_id, body.question)
    )
    return sse_answer(
        request,
        collection_id=collection_id,
        question=body.question,
        history=list(reversed(history)),
        selected_video_id=body.video_id,
        chat_id=chat_id,
        user_id=user.id,
    )
