"""Videos (summary), chats/messages, usage, health."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app import db
from app.auth import CurrentUser, get_current_user, get_writable_user
from app.rag.llm import LLMNotConfigured
from app.rag.summarize import SummaryUnavailable, generate_summary, get_cached
from app.services import api_keys, limits

router = APIRouter()


@router.get("/health", tags=["meta"])
async def health():
    try:
        await db.fetch_one("select 1 as ok")
        database = "ok"
    except Exception:  # noqa: BLE001
        database = "down"
    return {"status": "ok", "database": database}


@router.get("/videos/{video_id}/summary", tags=["videos"])
async def video_summary(video_id: str, generate: bool = True, user: CurrentUser = Depends(get_current_user)):
    """Cached summary, or generate one (counts toward the plan). generate=false only checks the cache."""
    video = await db.fetch_one(
        """select v.id from videos v join collections c on c.id = v.collection_id
           where v.id = %s and c.user_id = %s""",
        (video_id, user.id),
    )
    if video is None:
        raise HTTPException(404, "Video not found")
    cached = await get_cached(video_id)
    if cached:
        return {"cached": True, "summary": cached}
    if not generate:
        return {"cached": False, "summary": None}
    await limits.check_and_count(user.id, "summaries")
    try:
        return {"cached": False, "summary": await generate_summary(video_id)}
    except SummaryUnavailable as exc:
        await limits.refund(user.id, "summaries")
        raise HTTPException(409, str(exc)) from exc
    except LLMNotConfigured as exc:
        await limits.refund(user.id, "summaries")
        raise HTTPException(503, "The AI service isn't configured on the server.") from exc
    except Exception as exc:
        await limits.refund(user.id, "summaries")
        if "RateLimit" in type(exc).__name__:
            raise HTTPException(429, "We're busy right now. Try again in a minute.") from exc
        raise


@router.get("/chats/{chat_id}/messages", tags=["chats"])
async def chat_messages(chat_id: str, user: CurrentUser = Depends(get_current_user)):
    chat = await db.fetch_one("select id from chats where id = %s and user_id = %s", (chat_id, user.id))
    if chat is None:
        raise HTTPException(404, "Chat not found")
    return await db.fetch_all(
        """select id, role, content, citations, sources, not_covered, feedback, latency_ms, created_at
           from messages where chat_id = %s order by created_at""",
        (chat_id,),
    )


@router.delete("/chats/{chat_id}", status_code=204, tags=["chats"])
async def delete_chat(chat_id: str, user: CurrentUser = Depends(get_current_user)):
    await db.execute("delete from chats where id = %s and user_id = %s", (chat_id, user.id))


class FeedbackIn(BaseModel):
    value: Literal[-1, 0, 1]


@router.post("/messages/{message_id}/feedback", tags=["chats"])
async def feedback(message_id: str, body: FeedbackIn, user: CurrentUser = Depends(get_current_user)):
    row = await db.fetch_one(
        """update messages m set feedback = %s
           from chats c where m.id = %s and m.chat_id = c.id and c.user_id = %s and m.role = 'assistant'
           returning m.id""",
        (body.value or None, message_id, user.id),
    )
    if row is None:
        raise HTTPException(404, "Message not found")
    return {"ok": True}


@router.get("/me/usage", tags=["me"])
async def my_usage(user: CurrentUser = Depends(get_current_user)):
    usage = await limits.get_usage(user.id)
    profile = await db.fetch_one("select name, waitlist_plan from profiles where id = %s", (user.id,))
    return {
        **usage,
        "email": user.email,
        "name": profile["name"] if profile else None,
        "waitlist_plan": profile["waitlist_plan"] if profile else None,
    }


class WaitlistIn(BaseModel):
    plan: Literal["pro", "creator"]


@router.post("/me/waitlist", tags=["me"])
async def join_waitlist(body: WaitlistIn, user: CurrentUser = Depends(get_writable_user)):
    """Paid plans aren't live yet; record interest instead of charging."""
    await limits.get_plan(user.id)  # ensures the profile row exists
    await db.execute("update profiles set waitlist_plan = %s where id = %s", (body.plan, user.id))
    return {"ok": True, "plan": body.plan}


class ApiKeyIn(BaseModel):
    name: str = "MCP key"


@router.get("/me/api-keys", tags=["me"])
async def list_api_keys(user: CurrentUser = Depends(get_current_user)):
    return await api_keys.list_keys(user.id)


@router.post("/me/api-keys", status_code=201, tags=["me"])
async def create_api_key(body: ApiKeyIn, user: CurrentUser = Depends(get_writable_user)):
    """Returns the full key once; only its hash is stored."""
    await limits.get_plan(user.id)
    try:
        return await api_keys.create_key(user.id, body.name.strip()[:60] or "MCP key")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/me/api-keys/{key_id}", status_code=204, tags=["me"])
async def revoke_api_key(key_id: str, user: CurrentUser = Depends(get_writable_user)):
    if not await api_keys.revoke_key(user.id, key_id):
        raise HTTPException(404, "Key not found")
