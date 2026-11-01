from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app import db
from app.auth import CurrentUser, get_current_user
from app.rag.streaming import sse_answer
from app.services import limits
from app.services.indexing import ACTIVE

router = APIRouter(prefix="/collections", tags=["collections"])


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    chat_id: str | None = None
    video_id: str | None = None  # currently selected video (for "summarize this")


async def get_owned_collection(collection_id: str, user_id: str) -> dict:
    row = await db.fetch_one(
        f"select * from collections c where id = %s and user_id = %s and {ACTIVE}", (collection_id, user_id)
    )
    if row is None:
        raise HTTPException(404, "This video or playlist doesn't exist or has expired.")
    return row


@router.get("")
async def list_collections(user: CurrentUser = Depends(get_current_user)):
    return await db.fetch_all(
        f"""select c.id, c.title, c.thumbnail_url, c.youtube_playlist_id, c.source_url, c.video_count,
                   c.total_seconds, c.status, c.created_at, c.expires_at
            from collections c
            where c.user_id = %s and {ACTIVE} and c.video_count > 0
            order by c.created_at desc""",
        (user.id,),
    )


async def collection_detail(collection: dict) -> dict:
    videos = await db.fetch_all(
        """select id, youtube_video_id, title, thumbnail_url, position, duration_s, chapters, status, source
           from videos where collection_id = %s and status = 'ready' order by position""",
        (collection["id"],),
    )
    return {**collection, "videos": videos}


@router.get("/{collection_id}")
async def get_collection(collection_id: str, user: CurrentUser = Depends(get_current_user)):
    return await collection_detail(await get_owned_collection(collection_id, user.id))


@router.delete("/{collection_id}", status_code=204)
async def delete_collection(collection_id: str, user: CurrentUser = Depends(get_current_user)):
    await get_owned_collection(collection_id, user.id)
    await db.execute("delete from collections where id = %s", (collection_id,))


@router.get("/{collection_id}/chats")
async def list_chats(collection_id: str, user: CurrentUser = Depends(get_current_user)):
    await get_owned_collection(collection_id, user.id)
    return await db.fetch_all(
        "select id, title, created_at from chats where collection_id = %s and user_id = %s order by created_at desc",
        (collection_id, user.id),
    )


@router.post("/{collection_id}/ask")
async def ask(collection_id: str, body: AskIn, request: Request, user: CurrentUser = Depends(get_current_user)):
    await get_owned_collection(collection_id, user.id)

    if body.chat_id:
        chat = await db.fetch_one(
            "select id from chats where id = %s and user_id = %s and collection_id = %s",
            (body.chat_id, user.id, collection_id),
        )
        if chat is None:
            raise HTTPException(404, "Chat not found")
    else:
        chat = await db.fetch_one(
            "insert into chats (user_id, collection_id, title) values (%s, %s, %s) returning id",
            (user.id, collection_id, body.question[:80]),
        )
    chat_id = str(chat["id"])

    paused_reason = await limits.take_ai_answer(user.id)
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
        usage_key=user.id,
        paused_reason=paused_reason,
    )
