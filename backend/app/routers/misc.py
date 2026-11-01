"""Chats/messages, usage, personal keys, health."""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import db
from app.auth import CurrentUser, get_current_user
from app.services import api_keys, limits

router = APIRouter()
log = logging.getLogger("health")

STORAGE_WARN_MB = 400


@router.get("/health", tags=["meta"])
async def health():
    """Uptime check. Also warns in the logs when the free 500 MB database passes 400 MB."""
    size_mb = None
    try:
        row = await db.fetch_one("select public.database_size_mb() as mb")
        size_mb = row["mb"]
        database = "ok"
    except Exception:  # noqa: BLE001
        database = "down"
    if size_mb is not None and size_mb > STORAGE_WARN_MB:
        log.warning("database is %d MB (free tier limit is 500 MB)", size_mb)
    return {"status": "ok", "database": database, "storage_warning": bool(size_mb and size_mb > STORAGE_WARN_MB)}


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
    """Today's usage against the free limits."""
    usage = await limits.get_usage(user.id)
    profile = await db.fetch_one("select name from profiles where id = %s", (user.id,))
    if profile is None:  # the signup trigger normally creates it
        await db.execute("insert into profiles (id) values (%s) on conflict do nothing", (user.id,))
    return {**usage, "email": user.email, "name": profile["name"] if profile else None}


class ApiKeyIn(BaseModel):
    name: str = Field("MCP key", max_length=60)


@router.get("/me/api-keys", tags=["me"])
async def list_api_keys(user: CurrentUser = Depends(get_current_user)):
    return await api_keys.list_keys(user.id)


@router.post("/me/api-keys", status_code=201, tags=["me"])
async def create_api_key(body: ApiKeyIn, user: CurrentUser = Depends(get_current_user)):
    """Returns the full key once; only its hash is stored. Used by MCP clients and the browser extension."""
    try:
        return await api_keys.create_key(user.id, body.name.strip()[:60] or "MCP key")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.delete("/me/api-keys/{key_id}", status_code=204, tags=["me"])
async def revoke_api_key(key_id: str, user: CurrentUser = Depends(get_current_user)):
    if not await api_keys.revoke_key(user.id, key_id):
        raise HTTPException(404, "Key not found")
