"""MCP server: lets Claude Desktop, Cursor and other MCP clients search a user's
indexed videos. Served over streamable HTTP at /mcp and authenticated with a
personal API key (Authorization: Bearer sk_askv_...), created in Settings.

Tools: list_collections, find_moment, ask_videos, summarize_video.
"""

import re

from fastapi import HTTPException
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings

from app import db
from app.config import get_settings
from app.rag.citations import CITATION
from app.rag.graph import answer_question
from app.rag.retrieval import fmt_time, keyword_query, search
from app.rag.summarize import SummaryUnavailable, generate_summary, get_cached
from app.services import api_keys, limits
from app.services.embeddings import aembed_query
from app.services.youtube import YouTubeError, parse_youtube_url

INSTRUCTIONS = """Search the user's indexed YouTube videos and playlists.
Call list_collections first if you don't know which collection to use.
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
        """select id, title, video_count, total_seconds, status from collections
           where user_id = %s and status in ('ready', 'partial', 'indexing') order by created_at desc""",
        (user_id,),
    )


async def _resolve_collection(user_id: str, ref: str | None) -> dict:
    collections = await _ready_collections(user_id)
    if not collections:
        raise ToolError("You have no indexed collections yet. Add a playlist in the web app first.")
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
        raise ToolError(f'No collection matches "{ref}". Call list_collections to see them.')
    raise ToolError(f'"{ref}" matches several collections: ' + "; ".join(f"{c['title']} (id {c['id']})" for c in matches))


async def _videos(collection_id: str) -> list[dict]:
    return await db.fetch_all(
        """select id, position, title, youtube_video_id, duration_s, status
           from videos where collection_id = %s order by position""",
        (collection_id,),
    )


def _best_moment(segments: list, query: str, fallback: float) -> tuple[float, str]:
    """Pick the caption line inside a chunk that best matches the query terms."""
    terms = set(keyword_query(query).split(" or "))
    best, best_score = None, 0
    for start, text in segments:
        words = set(re.findall(r"[a-z0-9]+", text.lower()))
        score = len(terms & words)
        if score > best_score:
            best, best_score = (float(start), text), score
    if best:
        return best
    return fallback, segments[0][1] if segments else ""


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


def _plan_error(exc: HTTPException) -> ToolError:
    detail = exc.detail if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
    return ToolError(detail.get("message", "Plan limit reached"))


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

    @mcp.tool(description="List the user's indexed video collections (playlists or single videos).")
    async def list_collections() -> list[dict]:
        rows = await _ready_collections(_user_id())
        return [
            {
                "id": str(c["id"]),
                "title": c["title"],
                "videos": c["video_count"],
                "hours": round(c["total_seconds"] / 3600, 1),
                "status": c["status"],
            }
            for c in rows
        ]

    @mcp.tool(
        description="Find the moments where a topic is discussed. Returns timestamps with YouTube links and the "
        "transcript snippet. Searches one collection, or all collections if none is given. No AI answer, no quota used."
    )
    async def find_moment(query: str, collection: str | None = None, limit: int = 5) -> list[dict]:
        user_id = _user_id()
        targets = [await _resolve_collection(user_id, collection)] if collection else await _ready_collections(user_id)
        if not targets:
            raise ToolError("You have no indexed collections yet.")
        vec = await aembed_query(query)
        hits = []
        for c in targets[:20]:
            for row in await search(str(c["id"]), query, limit=max(limit, 5), vec=vec):
                t, line = _best_moment(row["segments"] or [], query, float(row["start_s"]))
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
        "with timestamp links, or says the topic isn't covered. Counts toward the user's monthly questions."
    )
    async def ask_videos(question: str, collection: str | None = None) -> dict:
        user_id = _user_id()
        c = await _resolve_collection(user_id, collection)
        try:
            await limits.check_and_count(user_id, "questions")
        except HTTPException as exc:
            raise _plan_error(exc) from exc
        videos = await _videos(str(c["id"]))
        try:
            result = await answer_question(str(c["id"]), question, videos)
        except Exception:
            await limits.refund(user_id, "questions")
            raise
        return {
            "collection": c["title"],
            "answer": _linkify(result.get("answer", ""), videos),
            "not_covered": bool(result.get("not_covered")),
            "sources": [
                {
                    "video": f"{s['position']}. {s['title']}",
                    "range": f"{fmt_time(s['start_s'])}-{fmt_time(s['end_s'])}",
                    "url": yt_link(s["youtube_video_id"], s["start_s"]),
                }
                for s in result.get("sources", [])
            ],
        }

    @mcp.tool(
        description="Chapter-wise summary of one video, each point with a timestamp link. `video` is a YouTube URL "
        "or video id from one of the user's collections. Cached; a new summary counts toward the monthly limit."
    )
    async def summarize_video(video: str) -> str:
        user_id = _user_id()
        try:
            yt_id = parse_youtube_url(video).id
        except YouTubeError:
            yt_id = video.strip()
        row = await db.fetch_one(
            """select v.id, v.title, v.youtube_video_id from videos v join collections c on c.id = v.collection_id
               where c.user_id = %s and (v.youtube_video_id = %s or v.id::text = %s) and v.status = 'ready'
               order by v.created_at desc limit 1""",
            (user_id, yt_id, video.strip()),
        )
        if row is None:
            raise ToolError("That video isn't in your indexed collections. Add it in the web app first.")
        summary = await get_cached(str(row["id"]))
        if summary is None:
            try:
                await limits.check_and_count(user_id, "summaries")
            except HTTPException as exc:
                raise _plan_error(exc) from exc
            try:
                summary = await generate_summary(str(row["id"]))
            except SummaryUnavailable as exc:
                await limits.refund(user_id, "summaries")
                raise ToolError(str(exc)) from exc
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
