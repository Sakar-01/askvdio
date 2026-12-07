"""Drive the MCP endpoint over HTTP with the database layer stubbed out."""

import json
from contextlib import asynccontextmanager

import httpx
import pytest

from app import mcp_server
from app.services import api_keys

KEY = "sk_askv_testkey"
HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


def rpc(id_, method, params=None):
    return {"jsonrpc": "2.0", "id": id_, "method": method, "params": params or {}}


@pytest.fixture
def stubs(monkeypatch):
    async def user_for_key(key):
        return "user-1" if key == KEY else None

    async def ready_collections(user_id):
        assert user_id == "user-1"
        return [{"id": "c1", "title": "Neural Networks", "video_count": 4, "total_seconds": 7200, "expires_at": None}]

    async def videos(collection_id):
        return [{"id": "v1", "position": 1, "title": "Intro", "youtube_video_id": "aaaaaaaaaaa", "duration_s": 600, "status": "ready"}]

    monkeypatch.setattr(api_keys, "user_for_key", user_for_key)
    monkeypatch.setattr(mcp_server, "_ready_collections", ready_collections)
    monkeypatch.setattr(mcp_server, "ready_videos", videos)


@asynccontextmanager
async def mcp_client():
    # entered and exited in the same task (anyio cancel scopes require it)
    app = mcp_server.mcp_http_app()
    async with mcp_server.mcp.session_manager.run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c


async def test_rejects_missing_or_bad_key(stubs):
    async with mcp_client() as client:
        init = rpc(1, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        assert (await client.post("/mcp", json=init, headers=HEADERS)).status_code == 401
        bad = {**HEADERS, "Authorization": "Bearer sk_askv_wrong"}
        assert (await client.post("/mcp", json=init, headers=bad)).status_code == 401


async def test_list_tools_and_call(stubs):
    async with mcp_client() as client:
        h = {**HEADERS, "Authorization": f"Bearer {KEY}"}
        init = rpc(1, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        r = await client.post("/mcp", json=init, headers=h)
        assert r.status_code == 200, r.text

        r = await client.post("/mcp", json=rpc(2, "tools/list"), headers=h)
        names = {t["name"] for t in r.json()["result"]["tools"]}
        assert names == {"list_my_videos", "find_moment", "ask_videos", "summarize_video"}

        r = await client.post("/mcp", json=rpc(3, "tools/call", {"name": "list_my_videos", "arguments": {}}), headers=h)
        result = r.json()["result"]
        assert not result.get("isError"), result
        text = json.dumps(result)
        assert "Neural Networks" in text and '"hours": 2.0' in text.replace('\\"', '"')


def test_linkify():
    videos = [
        {"position": 1, "youtube_video_id": "aaaaaaaaaaa"},
        {"position": 3, "youtube_video_id": "bbbbbbbbbbb"},
    ]
    out = mcp_server._linkify("Backprop is introduced here [v3@754]. Bogus [v9@1].", videos)
    assert "[Video 3 · 12:34](https://www.youtube.com/watch?v=bbbbbbbbbbb&t=754s)" in out
    assert "[v9@1]" not in out
