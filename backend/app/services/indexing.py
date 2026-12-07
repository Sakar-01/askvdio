"""Index transcripts that arrive from the extension or a paste: check limits, chunk,
embed and store. Runs inside the request; a 2-hour video takes well under a minute.

A playlist is imported one video per request: each request names the playlist, and
videos are appended to the user's collection for it."""

import asyncio
import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import partial

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from app import db
from app.config import get_settings
from app.services import limits
from app.services.chunking import Segment, build_chunks
from app.services.embeddings import aembed_passages, embed_passages
from app.services.youtube import fetch_video_meta, parse_chapters, thumbnail_for

log = logging.getLogger("indexing")

# Not yet expired (rows linger until the nightly cleanup job deletes them).
ACTIVE = "(c.expires_at is null or c.expires_at > now())"


class ImportFailed(HTTPException):
    def __init__(self, code: str, message: str, http_status: int = 422):
        super().__init__(http_status, detail={"code": code, "message": message})


def no_transcript() -> ImportFailed:
    return ImportFailed("no_transcript", "This video has no transcript, so it can't be indexed.")


def too_long() -> ImportFailed:
    hours = get_settings().max_video_seconds // 3600
    return ImportFailed("too_long", f"Videos up to {hours} hours are supported on the free version.")


@dataclass
class VideoIn:
    youtube_video_id: str
    segments: list[Segment]
    title: str | None = None
    duration_s: int | None = None
    description: str | None = None
    chapters: list[dict] = field(default_factory=list)  # [{title, start_s}]
    source: str = "extension"


async def index_video(
    video: dict,
    segments: Sequence[Segment],
    target_s: float | None = None,
    bounded: bool = True,
    on_progress: Callable[[float, str], None] | None = None,
) -> int:
    """Chunk, embed and store one video's transcript. Returns the chunk count.

    bounded=False ignores chapters/topic shifts (used by eval chunk-size experiments).
    on_progress(fraction, stage) may be called from a worker thread."""
    settings = get_settings()
    chapters = (video["chapters"] or []) if bounded else []
    report = on_progress or (lambda _f, _s: None)
    # Without chapters, finding topic shifts embeds ~30 s blocks first (about 2/3 of the work).
    topic_split = settings.topic_split and bounded and not chapters
    embed_fn = (
        partial(embed_passages, on_progress=lambda done, total: report(0.05 + 0.55 * done / total, "Finding topics"))
        if topic_split
        else None
    )
    split_end = 0.6 if topic_split else 0.05
    report(0.02, "Splitting transcript")
    target = target_s or settings.chunk_target_s
    chunks = await asyncio.to_thread(
        build_chunks,
        segments,
        chapters,
        embed_fn,
        target,
        min(settings.chunk_overlap_s, target / 4),
        min(settings.chunk_min_s, target / 3),
    )
    if not chunks:
        raise no_transcript()
    # Prefix chapter + title so short chunks still carry context for retrieval.
    texts = [f"{video['title']}. {c.chapter or ''}. {c.text}" for c in chunks]
    report(split_end, "Embedding")
    vectors = await aembed_passages(
        texts, on_progress=lambda done, total: report(split_end + (0.95 - split_end) * done / total, "Embedding")
    )
    report(0.96, "Saving")

    async with db.connection() as conn:
        async with conn.transaction():
            await conn.execute("delete from chunks where video_id = %s", (video["id"],))
            async with conn.cursor() as cur:
                await cur.executemany(
                    """insert into chunks (video_id, collection_id, start_s, end_s, chapter, text, segments, embedding)
                       values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    [
                        (video["id"], video["collection_id"], c.start_s, c.end_s, c.chapter, c.text, Jsonb(c.segments), vec)
                        for c, vec in zip(chunks, vectors)
                    ],
                )
            await conn.execute("update videos set status = 'ready' where id = %s", (video["id"],))
    return len(chunks)


async def ready_videos(collection_id: str) -> list[dict]:
    """A collection's searchable videos, in playlist order."""
    return await db.fetch_all(
        """select id, position, title, youtube_video_id, duration_s, status
           from videos where collection_id = %s and status = 'ready' order by position""",
        (collection_id,),
    )


async def transcript_lines(video_id: str) -> list[tuple[float, str]]:
    """Rebuild a video's transcript as (start_s, text) lines from its chunks.
    The raw transcript isn't stored; overlapping chunks repeat lines, so dedupe by start time."""
    seen: dict[int, str] = {}
    for c in await db.fetch_all("select segments from chunks where video_id = %s order by start_s", (video_id,)):
        for start, text in c["segments"]:
            seen.setdefault(int(float(start) * 10), text)
    return [(k / 10, text) for k, text in sorted(seen.items())]


async def complete_metadata(v: VideoIn) -> VideoIn:
    """Fill in a missing title/duration/chapters from the optional Data API, then the transcript."""
    if not v.title or not v.duration_s or (not v.chapters and not v.description):
        meta = await fetch_video_meta(v.youtube_video_id)
        if meta:
            v.title = v.title or meta.title
            v.duration_s = v.duration_s or meta.duration_s
            if not v.chapters and not v.description:
                v.chapters = [{"title": c.title, "start_s": c.start_s} for c in meta.chapters]
    last = v.segments[-1].end if v.segments else 0
    v.duration_s = int(max(v.duration_s or 0, last))
    if not v.chapters and v.description:
        v.chapters = [{"title": c.title, "start_s": c.start_s} for c in parse_chapters(v.description, v.duration_s)]
    v.title = (v.title or f"YouTube video {v.youtube_video_id}")[:300]
    return v


def expiry() -> datetime:
    return datetime.now(UTC) + timedelta(days=get_settings().video_ttl_days)


async def create_collection(
    conn, *, user_id: str | None, title: str, playlist_id: str | None, source_url: str | None
) -> dict:
    cur = await conn.execute(
        """insert into collections (user_id, youtube_playlist_id, source_url, title, expires_at, status)
           values (%s, %s, %s, %s, %s, 'ready') returning *""",
        (user_id, playlist_id, source_url, title[:300], expiry()),
    )
    return await cur.fetchone()


async def add_video(conn, collection: dict, v: VideoIn) -> dict:
    cur = await conn.execute(
        """insert into videos (collection_id, youtube_video_id, title, thumbnail_url, position, duration_s,
                               chapters, status, source, expires_at)
           values (%s, %s, %s, %s,
                   (select coalesce(max(position), 0) + 1 from videos where collection_id = %s),
                   %s, %s, 'processing', %s, %s)
           returning *""",
        (
            collection["id"], v.youtube_video_id, v.title, thumbnail_for(v.youtube_video_id), collection["id"],
            v.duration_s, Jsonb(v.chapters), v.source, collection["expires_at"],
        ),
    )
    return await cur.fetchone()


async def refresh_totals(collection_id: str) -> None:
    await db.execute(
        """update collections c set
             video_count = s.n, total_seconds = s.secs,
             thumbnail_url = coalesce(c.thumbnail_url, s.thumb),
             status = case when s.n = 0 then 'failed' else 'ready' end
           from (select count(*)::int as n, coalesce(sum(duration_s), 0)::int as secs,
                        (array_agg(thumbnail_url order by position))[1] as thumb
                 from videos where collection_id = %(id)s and status = 'ready') s
           where c.id = %(id)s""",
        {"id": collection_id},
    )


async def _existing(user_id: str, youtube_video_id: str, playlist_id: str | None) -> tuple[dict | None, dict | None]:
    """The user's active collection for this playlist (or single video) and the video in it, if any.
    Expired leftovers are deleted so the user can re-index right away."""
    if playlist_id:
        await db.execute(
            "delete from collections c where user_id = %s and youtube_playlist_id = %s and not " + ACTIVE,
            (user_id, playlist_id),
        )
        collection = await db.fetch_one(
            "select * from collections c where user_id = %s and youtube_playlist_id = %s", (user_id, playlist_id)
        )
    else:
        await db.execute(
            f"""delete from collections c where user_id = %s and youtube_playlist_id is null and not {ACTIVE}
                and exists (select 1 from videos v where v.collection_id = c.id and v.youtube_video_id = %s)""",
            (user_id, youtube_video_id),
        )
        collection = await db.fetch_one(
            """select c.* from collections c join videos v on v.collection_id = c.id
               where c.user_id = %s and c.youtube_playlist_id is null and v.youtube_video_id = %s and v.status = 'ready'
               limit 1""",
            (user_id, youtube_video_id),
        )
    if collection is None:
        return None, None
    video = await db.fetch_one(
        "select * from videos where collection_id = %s and youtube_video_id = %s", (collection["id"], youtube_video_id)
    )
    return collection, video


_in_progress: set[tuple[str, str]] = set()


async def import_video(
    user_id: str,
    v: VideoIn,
    playlist_id: str | None = None,
    playlist_title: str | None = None,
    on_progress: Callable[[float, str], None] | None = None,
) -> dict:
    """Refuses a second run of a video that's still indexing: a retry would otherwise queue behind
    the first, use another daily add and create a duplicate."""
    key = (user_id, v.youtube_video_id)
    if key in _in_progress:
        raise ImportFailed(
            "already_indexing", "This video is still being indexed. Check your library in a few minutes.", 409
        )
    _in_progress.add(key)
    try:
        return await _import_video(user_id, v, playlist_id, playlist_title, on_progress)
    finally:
        _in_progress.discard(key)


async def _import_video(
    user_id: str,
    v: VideoIn,
    playlist_id: str | None,
    playlist_title: str | None,
    on_progress: Callable[[float, str], None] | None,
) -> dict:
    settings = get_settings()
    if not v.segments:
        raise no_transcript()
    v = await complete_metadata(v)
    if v.duration_s > settings.max_video_seconds + 30:
        raise too_long()

    collection, video = await _existing(user_id, v.youtube_video_id, playlist_id)
    if video is not None and video["status"] == "ready":
        return _result(collection, video, already_indexed=True)
    if collection is not None and playlist_id:
        count = await db.fetch_one(
            "select count(*)::int as n from videos where collection_id = %s and status = 'ready'", (collection["id"],)
        )
        if count["n"] >= settings.playlist_max_videos:
            raise ImportFailed(
                "playlist_full", f"Playlists can have up to {settings.playlist_max_videos} videos on the free version."
            )

    await limits.take_video(user_id)
    created = collection is None
    try:
        async with db.connection() as conn:
            async with conn.transaction():
                if video is not None:  # a failed earlier attempt
                    await conn.execute("delete from videos where id = %s", (video["id"],))
                if collection is None:
                    title = (playlist_title or v.title) if playlist_id else v.title
                    url = (
                        f"https://www.youtube.com/playlist?list={playlist_id}"
                        if playlist_id
                        else f"https://www.youtube.com/watch?v={v.youtube_video_id}"
                    )
                    collection = await create_collection(
                        conn, user_id=user_id, title=title or "Untitled", playlist_id=playlist_id, source_url=url
                    )
                video = await add_video(conn, collection, v)
        chunks = await index_video(video, v.segments, on_progress=on_progress)
    except Exception:
        await limits.refund_video(user_id)
        if video is not None:
            await db.execute("delete from videos where id = %s and status <> 'ready'", (video["id"],))
        if created and collection is not None:
            await db.execute(
                "delete from collections c where id = %s and not exists (select 1 from videos v where v.collection_id = c.id)",
                (collection["id"],),
            )
        raise
    await refresh_totals(str(collection["id"]))
    log.info("indexed %s for %s (%d chunks, %s)", v.youtube_video_id, user_id, chunks, v.source)
    return _result(collection, video, already_indexed=False, chunks=chunks)


def _result(collection: dict, video: dict, already_indexed: bool, chunks: int | None = None) -> dict:
    return {
        "collection_id": str(collection["id"]),
        "video_id": str(video["id"]),
        "title": video["title"],
        "duration_s": video["duration_s"],
        "expires_at": collection["expires_at"],
        "already_indexed": already_indexed,
        "chunks": chunks,
    }
