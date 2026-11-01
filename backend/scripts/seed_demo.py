"""Add (or refresh) a playlist in the public demo library, indexed from THIS machine.
Demo collections never expire. Run it once per playlist (the library shows 2-3):

    pip install -r requirements-dev.txt
    python -m scripts.seed_demo "https://www.youtube.com/playlist?list=..." --summaries \
        --questions "Where is backpropagation explained?" "What is a loss function?" "Summarize video 1"

Needs YOUTUBE_API_KEY (playlist details) and GROQ_API_KEY (for --summaries) in .env.
"""

import argparse
import asyncio

from youtube_transcript_api._errors import CouldNotRetrieveTranscript

from app import db
from app.rag.summarize import generate_summary, get_cached
from app.services.indexing import VideoIn, add_video, create_collection, index_video, refresh_totals
from app.services.youtube import fetch_collection_meta
from scripts.fetch_transcript import fetch_transcript


async def main(url: str, summaries: bool, max_videos: int, questions: list[str]) -> None:
    await db.open_pool()
    meta = await fetch_collection_meta(url, max_videos=max_videos)
    print(f"{meta.title}: {len(meta.videos)} videos, {meta.total_seconds / 3600:.1f} h")

    # Replace an earlier copy of the same playlist/video; other demo playlists stay.
    if meta.youtube_playlist_id:
        await db.execute("delete from collections where is_demo and youtube_playlist_id = %s", (meta.youtube_playlist_id,))
    else:
        await db.execute("delete from collections where is_demo and source_url = %s", (url,))

    async with db.connection() as conn:
        collection = await create_collection(
            conn, user_id=None, title=meta.title, playlist_id=meta.youtube_playlist_id, source_url=url,
            is_demo=True, example_questions=questions[:3],
        )

    for v in meta.videos:
        if v.skip_reason:
            print(f"  skip {v.title[:60]}: {v.skip_reason}")
            continue
        try:
            segments = await asyncio.to_thread(fetch_transcript, v.youtube_video_id)
        except CouldNotRetrieveTranscript as exc:
            print(f"  skip {v.title[:60]}: no captions ({type(exc).__name__})")
            continue
        video_in = VideoIn(
            youtube_video_id=v.youtube_video_id,
            segments=segments,
            title=v.title,
            duration_s=v.duration_s,
            chapters=[{"title": c.title, "start_s": c.start_s} for c in v.chapters],
            source="demo",
        )
        async with db.connection() as conn:
            video = await add_video(conn, collection, video_in)
        n = await index_video(video, segments)
        print(f"  indexed {v.title[:60]} ({n} chunks)")
    await refresh_totals(str(collection["id"]))

    if summaries:
        videos = await db.fetch_all(
            "select id, title from videos where collection_id = %s and status = 'ready' order by position",
            (collection["id"],),
        )
        for v in videos:
            if not await get_cached(str(v["id"])):
                print("  summarizing", v["title"][:60])
                await generate_summary(str(v["id"]))
    print("done:", collection["id"])
    await db.close_pool()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("url")
    parser.add_argument("--summaries", action="store_true", help="pre-generate summaries for every video")
    parser.add_argument("--max-videos", type=int, default=10)
    parser.add_argument("--questions", nargs="*", default=[], help="up to 3 example question chips")
    args = parser.parse_args()
    asyncio.run(main(args.url, args.summaries, args.max_videos, args.questions))
