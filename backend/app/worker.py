"""Background indexing worker: a loop inside the FastAPI process that claims
rows from the jobs table. Jobs are resumable per video, so a Render restart
mid-playlist only redoes the video that was in flight."""

import asyncio
import logging
from collections.abc import Awaitable, Callable

from psycopg.types.json import Jsonb

from app import db
from app.config import get_settings
from app.services.chunking import build_chunks
from app.services.embeddings import aembed_passages, embed_passages
from app.services.transcripts import TranscriptBlocked, TranscriptUnavailable, fetch_transcript

log = logging.getLogger("worker")

STALE_LOCK = "10 minutes"
MAX_ATTEMPTS = 3


async def update_job(job_id: str, **fields) -> None:
    sets = ", ".join(f"{k} = %({k})s" for k in fields)
    await db.execute(f"update jobs set {sets}, updated_at = now() where id = %(id)s", {**fields, "id": job_id})


async def claim_job() -> dict | None:
    return await db.fetch_one(
        f"""update jobs set status = 'running', locked_at = now(), attempts = attempts + 1, updated_at = now()
            where id = (
              select id from jobs
              where (status = 'queued')
                 or (status = 'running' and locked_at < now() - interval '{STALE_LOCK}')
              order by created_at
              for update skip locked
              limit 1
            )
            returning *"""
    )


async def _noop_stage(_stage: str) -> None:
    return None


async def index_video(
    video: dict,
    on_stage: Callable[[str], Awaitable[None]] = _noop_stage,
    target_s: float | None = None,
    bounded: bool = True,
) -> int:
    """Fetch captions, chunk, embed and store one video. Returns chunk count.

    bounded=False ignores chapters/topic shifts (used by eval chunk-size experiments)."""
    settings = get_settings()
    await on_stage("fetching")
    segments, _lang = await asyncio.to_thread(fetch_transcript, video["youtube_video_id"])
    await on_stage("chunking")
    chapters = (video["chapters"] or []) if bounded else []
    embed_fn = embed_passages if settings.topic_split and bounded else None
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
        raise TranscriptUnavailable("Captions contained no speech")
    await on_stage("embedding")
    # Prefix chapter + title so short chunks still carry context for retrieval.
    texts = [f"{video['title']}. {c.chapter or ''}. {c.text}" for c in chunks]
    vectors = await aembed_passages(texts)

    async with db.connection() as conn:
        async with conn.transaction():
            await conn.execute("delete from chunks where video_id = %s", (video["id"],))
            async with conn.cursor() as cur:
                await cur.executemany(
                    """insert into chunks (video_id, collection_id, start_s, end_s, chapter, text, segments, embedding)
                       values (%s, %s, %s, %s, %s, %s, %s, %s)""",
                    [
                        (
                            video["id"],
                            video["collection_id"],
                            c.start_s,
                            c.end_s,
                            c.chapter,
                            c.text,
                            Jsonb(c.segments),
                            vec,
                        )
                        for c, vec in zip(chunks, vectors)
                    ],
                )
            await conn.execute("update videos set status = 'ready', skip_reason = null where id = %s", (video["id"],))
    return len(chunks)


async def run_job(job: dict) -> None:
    job_id, collection_id = job["id"], job["collection_id"]
    await db.execute("update collections set status = 'indexing' where id = %s", (collection_id,))
    videos = await db.fetch_all(
        "select * from videos where collection_id = %s order by position", (collection_id,)
    )
    total = len(videos) or 1
    blocked = False

    for i, video in enumerate(videos):
        if video["status"] in ("ready", "skipped"):
            continue
        label = f"Video {video['position']} of {len(videos)}: {video['title'][:80]}"
        await update_job(job_id, stage="fetching", detail=label, progress=int(100 * i / total))
        await db.execute("update videos set status = 'processing' where id = %s", (video["id"],))

        async def on_stage(stage: str) -> None:
            await update_job(job_id, stage=stage)

        try:
            n = await index_video(video, on_stage)
            await update_job(job_id, progress=int(100 * (i + 1) / total))
            log.info("indexed %s (%d chunks)", video["youtube_video_id"], n)
        except TranscriptUnavailable as exc:
            await db.execute(
                "update videos set status = 'skipped', skip_reason = %s where id = %s", (str(exc), video["id"])
            )
        except TranscriptBlocked as exc:
            blocked = True
            await db.execute(
                "update videos set status = 'failed', skip_reason = %s where id = %s", (str(exc), video["id"])
            )
        except Exception as exc:  # noqa: BLE001 - keep going with the rest of the playlist
            log.exception("video %s failed", video["youtube_video_id"])
            await db.execute(
                "update videos set status = 'failed', skip_reason = %s where id = %s",
                (f"Indexing error: {type(exc).__name__}", video["id"]),
            )

    counts = await db.fetch_one(
        """select count(*) filter (where status = 'ready')::int as ready,
                  count(*)::int as total
           from videos where collection_id = %s""",
        (collection_id,),
    )
    if counts["ready"] == 0:
        error = (
            "YouTube is blocking caption downloads from our server, so these videos couldn't be indexed."
            if blocked
            else "None of the videos have usable captions."
        )
        await db.execute("update collections set status = 'failed' where id = %s", (collection_id,))
        await update_job(job_id, status="failed", stage="failed", error=error, progress=100)
        return
    final = "ready" if counts["ready"] == counts["total"] else "partial"
    await db.execute("update collections set status = %s where id = %s", (final, collection_id))
    await update_job(job_id, status="done", stage="ready", progress=100, detail=None)


async def worker_loop(stop: asyncio.Event) -> None:
    settings = get_settings()
    log.info("indexing worker started")
    while not stop.is_set():
        try:
            job = await claim_job()
            if job is None:
                try:
                    await asyncio.wait_for(stop.wait(), timeout=settings.worker_poll_s)
                except TimeoutError:
                    pass
                continue
            if job["attempts"] > MAX_ATTEMPTS:
                await update_job(job["id"], status="failed", stage="failed", error="Too many attempts")
                await db.execute("update collections set status = 'failed' where id = %s", (job["collection_id"],))
                continue
            log.info("running job %s", job["id"])
            await run_job(job)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("worker iteration failed")
            await asyncio.sleep(settings.worker_poll_s)


async def enqueue(collection_id: str) -> str:
    row = await db.fetch_one(
        "insert into jobs (collection_id) values (%s) returning id", (collection_id,)
    )
    return str(row["id"])
