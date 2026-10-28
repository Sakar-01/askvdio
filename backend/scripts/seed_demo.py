"""Create (or refresh) the public demo collection and index it from THIS machine.

Run locally if YouTube blocks caption requests from your cloud host:
    python -m scripts.seed_demo "https://www.youtube.com/playlist?list=..." --summaries
"""

import argparse
import asyncio

from psycopg.types.json import Jsonb

from app import db
from app.rag.summarize import generate_summary, get_cached
from app.services.youtube import fetch_collection_meta
from app.worker import claim_job, enqueue, run_job


async def main(url: str, summaries: bool, max_videos: int) -> None:
    await db.open_pool()
    meta = await fetch_collection_meta(url, max_videos=max_videos)
    print(f"{meta.title}: {len(meta.videos)} videos, {meta.total_seconds / 3600:.1f} h")
    await db.execute("delete from collections where is_demo")
    collection = await db.fetch_one(
        """insert into collections (user_id, youtube_playlist_id, source_url, title, thumbnail_url,
                                    video_count, total_seconds, is_demo)
           values (null, %s, %s, %s, %s, %s, %s, true) returning id""",
        (meta.youtube_playlist_id, url, meta.title, meta.thumbnail_url, len(meta.videos), meta.total_seconds),
    )
    async with db.connection() as conn:
        async with conn.cursor() as cur:
            await cur.executemany(
                """insert into videos (collection_id, youtube_video_id, title, thumbnail_url, position, duration_s,
                                       chapters, status, skip_reason)
                   values (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                [
                    (
                        collection["id"], v.youtube_video_id, v.title, v.thumbnail_url, i, v.duration_s,
                        Jsonb([{"title": c.title, "start_s": c.start_s} for c in v.chapters]),
                        "skipped" if v.skip_reason else "pending", v.skip_reason,
                    )
                    for i, v in enumerate(meta.videos, start=1)
                ],
            )
    await enqueue(str(collection["id"]))
    job = await claim_job()
    assert job and str(job["collection_id"]) == str(collection["id"]), "another job was queued first; run again"
    await run_job(job)
    status = await db.fetch_one("select status from collections where id = %s", (collection["id"],))
    print("indexing finished:", status["status"])

    if summaries:
        videos = await db.fetch_all(
            "select id, title from videos where collection_id = %s and status = 'ready' order by position",
            (collection["id"],),
        )
        for v in videos:
            if not await get_cached(str(v["id"])):
                print("summarizing", v["title"])
                await generate_summary(str(v["id"]))
    await db.close_pool()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("--summaries", action="store_true", help="pre-generate summaries for every video")
    parser.add_argument("--max-videos", type=int, default=30)
    args = parser.parse_args()
    asyncio.run(main(args.url, args.summaries, args.max_videos))
