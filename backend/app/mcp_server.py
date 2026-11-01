"""MCP server: lets Claude Desktop, Cursor and other MCP clients search a user's
indexed videos. Served over streamable HTTP at /mcp and authenticated with a
personal API key (Authorization: Bearer sk_askv_...), created in Settings.

Tools: list_my_videos, find_moment, ask_videos, summarize_video. They use the
same daily limits as the web app.
"""

import re

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings

from app import db
from app.config import get_settings
from app.rag.citations import CITATION
from app.rag.graph import answer_question, search_moments
from app.rag.retrieval import best_moment, fmt_time, search
from app.rag.summarize import SummaryUnavailable, generate_summary, get_cached
from app.services import api_keys, limits
from app.services.embeddings import aembed_query
from app.services.indexing import ACTIVE
from app.services.youtube import YouTubeError, parse_youtube_url

INSTRUCTIONS = """Search the user's indexed YouTube videos and playlists.
Call list_my_videos first if you don't know which collection to use.
Use find_moment to locate where something is said (cheap, no AI answer),
ask_videos for a grounded answer with timestamp links, and summarize_video
for a chapter-wise summary. Always show the timestamp links to the user."""


class ApiKeyVerifier:
    async def verify_token(self, token: str) -> AccessToken | None:
        user_id = await api_keys.user_for_key(token)
        if user_id is None:
            return None
        return AccessToken(token=token, client_id=user_id, subject=user_id, scopes=[])


def _user_id() -> str:
    token = get_access_token()
    if token is None or not token.subject:
        raise ToolError("Not authenticated. Add an API key from Settings to your MCP client config.")
    return token.subject


def yt_link(youtube_video_id: str, t: float) -> str:
    return f"https://www.youtube.com/watch?v={youtube_video_id}&t={int(t)}s"


async def _ready_collections(user_id: str) -> list[dict]:
    return await db.fetch_all(
        f"""select id, title, video_count, total_seconds, expires_at from collections c
            where user_id = %s and video_count > 0 and {ACTIVE} order by created_at desc""",
        (user_id,),
    )


async def _resolve_collection(user_id: str, ref: str | None) -> dict:
    collections = await _ready_collections(user_id)
    if not collections:
        raise ToolError("You have no indexed videos. Index one with the AskVdio browser extension first.")
    if not ref:
        if len(collections) == 1:
            return collections[0]
        names = "; ".join(f"{c['title']} (id {c['id']})" for c in collections)
        raise ToolError(f"Which collection? Pass its id or title. Available: {names}")
    for c in collections:
        if str(c["id"]) == ref:
            return c
    matches = [c for c in collections if ref.lower() in c["title"].lower()]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise ToolError(f'No collection matches "{ref}". Call list_my_videos to see them.')
    raise ToolError(f'"{ref}" matches several collections: ' + "; ".join(f"{c['title']} (id {c['id']})" for c in matches))


async def _videos(collection_id: str) -> list[dict]:
    return await db.fetch_all(
        """select id, position, title, youtube_video_id, duration_s, status
           from videos where collection_id = %s and status = 'ready' order by position""",
        (collection_id,),
    )


def _linkify(answer: str, videos: list[dict]) -> str:
    by_pos = {v["position"]: v for v in videos}

    def repl(m: re.Match) -> str:
        v = by_pos.get(int(m.group(1)))
        t = int(m.group(2))
        if not v:
            return ""
        label = f"Video {v['position']} · {fmt_time(t)}" if len(videos) > 1 else fmt_time(t)
        return f"[{label}]({yt_link(v['youtube_video_id'], t)})"

    return CITATION.sub(repl, answer)


def _source_json(s: dict) -> dict:
    return {
        "video": f"{s['position']}. {s['title']}",
        "time": fmt_time(s["moment_s"]),
        "range": f"{fmt_time(s['start_s'])}-{fmt_time(s['end_s'])}",
        "url": yt_link(s["youtube_video_id"], s["moment_s"]),
        "snippet": s["text"][:400],
    }


def build_mcp() -> MCPServer:
    settings = get_settings()
    base = settings.public_api_url.rstrip("/")
    mcp = MCPServer(
        name="AskVdio",
        instructions=INSTRUCTIONS,
        token_verifier=ApiKeyVerifier(),
        auth=AuthSettings(
            issuer_url=(settings.supabase_url or base),
            resource_server_url=f"{base}/mcp",
            validate_token_resource=False,  # our API keys aren't audience-bound OAuth tokens
        ),
    )

    @mcp.tool(
        description="List the user's indexed videos and playlists (collections), with their videos and when they "
        "expire. Videos the user adds are kept for 2 days."
    )
    async def list_my_videos() -> list[dict]:
        out = []
        for c in await _ready_collections(_user_id()):
            videos = await _videos(str(c["id"]))
            out.append(
                {
                    "id": str(c["id"]),
                    "title": c["title"],
                    "hours": round(c["total_seconds"] / 3600, 1),
                    "expires_at": c["expires_at"].isoformat() if c["expires_at"] else None,
                    "videos": [
                        {"position": v["position"], "title": v["title"], "url": yt_link(v["youtube_video_id"], 0)}
                        for v in videos
                    ],
                }
            )
        return out

    @mcp.tool(
        description="Find the moments where a topic is discussed. Returns timestamps with YouTube links and the "
        "transcript snippet. Searches one collection, or all collections if none is given. No AI answer, no quota used."
    )
    async def find_moment(collection: str | None, query: str, limit: int = 5) -> list[dict]:
        user_id = _user_id()
        targets = [await _resolve_collection(user_id, collection)] if collection else await _ready_collections(user_id)
        if not targets:
            raise ToolError("You have no indexed videos yet.")
        vec = await aembed_query(query)
        hits = []
        for c in targets[:20]:
            for row in await search(str(c["id"]), query, limit=max(limit, 5), vec=vec):
                t, line = best_moment(row["segments"] or [], query, float(row["start_s"]))
                hits.append(
                    {
                        "collection": c["title"],
                        "video": f"{row['position']}. {row['title']}",
                        "chapter": row["chapter"],
                        "time": fmt_time(t),
                        "url": yt_link(row["youtube_video_id"], t),
                        "snippet": (line if len(line) > 80 else row["text"][:400]).strip(),
                        "relevance": round(float(row["similarity"]), 3),
                    }
                )
        hits.sort(key=lambda h: h["relevance"], reverse=True)
        return hits[: max(1, min(limit, 20))]

    @mcp.tool(
        description="Ask a question about a collection's videos. Returns an answer grounded only in the transcripts, "
        "with timestamp links, or says the topic isn't covered. Uses one of the user's daily AI answers; when they "
        "are used up it returns only the matching moments (search_only)."
    )
    async def ask_videos(collection: str | None, question: str) -> dict:
        user_id = _user_id()
        c = await _resolve_collection(user_id, collection)
        videos = await _videos(str(c["id"]))
        paused = await limits.take_ai_answer(user_id)
        if paused:
            result = await search_moments(str(c["id"]), question, videos)
            return {
                "collection": c["title"],
                "search_only": True,
                "note": f"{paused} AI answers return at midnight IST. Matching moments only:",
                "not_covered": bool(result.get("not_covered")),
                "moments": [_source_json(s) for s in result["sources"]],
            }
        try:
            result = await answer_question(str(c["id"]), question, videos)
        except Exception:
            await limits.refund_ai_answer(user_id)
            raise
        return {
            "collection": c["title"],
            "answer": _linkify(result.get("answer", ""), videos),
            "not_covered": bool(result.get("not_covered")),
            "sources": [_source_json(s) for s in result.get("sources", [])],
        }

    @mcp.tool(
        description="Chapter-wise summary of one video, each point with a timestamp link. `video` is a YouTube URL "
        "or video id from one of the user's collections. Cached; a new summary uses one daily AI answer."
    )
    async def summarize_video(video: str) -> str:
        user_id = _user_id()
        try:
            yt_id = parse_youtube_url(video).id
        except YouTubeError:
            yt_id = video.strip()
        row = await db.fetch_one(
            f"""select v.id, v.title, v.youtube_video_id from videos v join collections c on c.id = v.collection_id
                where c.user_id = %s and (v.youtube_video_id = %s or v.id::text = %s) and v.status = 'ready'
                  and {ACTIVE}
                order by v.created_at desc limit 1""",
            (user_id, yt_id, video.strip()),
        )
        if row is None:
            raise ToolError("That video isn't in your indexed videos (or it expired). Index it with the extension first.")
        summary = await get_cached(str(row["id"]))
        if summary is None:
            paused = await limits.take_ai_answer(user_id)
            if paused:
                raise ToolError(f"{paused} Summaries return at midnight IST.")
            try:
                summary = await generate_summary(str(row["id"]))
            except Exception as exc:
                await limits.refund_ai_answer(user_id)
                if isinstance(exc, SummaryUnavailable):
                    raise ToolError(str(exc)) from exc
                raise
        ytid = row["youtube_video_id"]
        lines = [f"# {row['title']}", "", summary.get("overview", "")]
        if summary.get("key_takeaways"):
            lines += ["", "**Key takeaways**"] + [f"- {k}" for k in summary["key_takeaways"]]
        for ch in summary["chapters"]:
            lines += ["", f"## [{fmt_time(ch['start_s'])}]({yt_link(ytid, ch['start_s'])}) {ch['title']}"]
            lines += [f"- {p['text']} ([{fmt_time(p['t'])}]({yt_link(ytid, p['t'])}))" for p in ch["points"]]
        return "\n".join(lines)

    return mcp


mcp = build_mcp()


def mcp_http_app():
    # Bearer auth protects the endpoint; Host checks would break behind Render's proxy.
    return mcp.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
