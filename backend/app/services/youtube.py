"""YouTube URL parsing, chapter parsing, and optional Data API v3 metadata.

The Data API (googleapis.com) is only used when YOUTUBE_API_KEY is set, to fill in
details for pasted transcripts. Transcripts themselves never come from the server."""

import re
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlparse

import httpx

from app.config import get_settings

API = "https://www.googleapis.com/youtube/v3"
_VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")


class YouTubeError(Exception):
    """User-facing error for a link that isn't a YouTube video or playlist."""


@dataclass
class ParsedUrl:
    kind: str  # "playlist" | "video"
    id: str


@dataclass
class Chapter:
    title: str
    start_s: int


@dataclass
class VideoMeta:
    youtube_video_id: str
    title: str
    duration_s: int
    thumbnail_url: str | None
    description: str = ""
    chapters: list[Chapter] = field(default_factory=list)


def parse_youtube_url(url: str) -> ParsedUrl:
    url = url.strip()
    if _VIDEO_ID.match(url):
        return ParsedUrl("video", url)
    if not re.match(r"^https?://", url):
        url = "https://" + url
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.").removeprefix("music.")
    qs = parse_qs(parsed.query)

    if host == "youtu.be":
        vid = parsed.path.lstrip("/").split("/")[0]
        if _VIDEO_ID.match(vid):
            return ParsedUrl("video", vid)
    elif host in ("youtube.com", "youtube-nocookie.com"):
        playlist = qs.get("list", [None])[0]
        # Auto-generated mixes (RD...) can't be listed by the Data API.
        if playlist and not playlist.startswith("RD"):
            return ParsedUrl("playlist", playlist)
        if parsed.path == "/watch" and _VIDEO_ID.match(qs.get("v", [""])[0]):
            return ParsedUrl("video", qs["v"][0])
        m = re.match(r"^/(?:shorts|embed|live|v)/([A-Za-z0-9_-]{11})", parsed.path)
        if m:
            return ParsedUrl("video", m.group(1))
    raise YouTubeError("That doesn't look like a YouTube video or playlist link.")


_ISO_DURATION = re.compile(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?")


def parse_iso_duration(value: str) -> int:
    m = _ISO_DURATION.fullmatch(value or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


_CHAPTER_LINE = re.compile(r"^\s*[\(\[]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\)\]]?\s*[-–—:|.]*\s*(.+?)\s*$")


def _ts_to_seconds(ts: str) -> int:
    parts = [int(p) for p in ts.split(":")]
    total = 0
    for p in parts:
        total = total * 60 + p
    return total


def parse_chapters(description: str, duration_s: int) -> list[Chapter]:
    """YouTube's chapter rules: first at 0:00, at least 3, ascending."""
    chapters: list[Chapter] = []
    for line in (description or "").splitlines():
        m = _CHAPTER_LINE.match(line)
        if not m:
            continue
        start = _ts_to_seconds(m.group(1))
        title = m.group(2).strip(" -–—|")
        if not title or (duration_s and start >= duration_s):
            continue
        if chapters and start <= chapters[-1].start_s:
            continue
        chapters.append(Chapter(title=title[:200], start_s=start))
    if len(chapters) < 3 or chapters[0].start_s != 0:
        return []
    return chapters


def _best_thumb(thumbs: dict) -> str | None:
    for key in ("maxres", "standard", "high", "medium", "default"):
        if key in thumbs:
            return thumbs[key]["url"]
    return None


def _to_video_meta(vid: str, item: dict) -> VideoMeta:
    sn, cd = item["snippet"], item["contentDetails"]
    duration = parse_iso_duration(cd.get("duration", ""))
    meta = VideoMeta(
        youtube_video_id=vid,
        title=sn.get("title", "Untitled"),
        duration_s=duration,
        thumbnail_url=_best_thumb(sn.get("thumbnails", {})),
        description=sn.get("description", ""),
    )
    meta.chapters = parse_chapters(meta.description, duration)
    return meta


def thumbnail_for(youtube_video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{youtube_video_id}/hqdefault.jpg"


async def fetch_video_meta(youtube_video_id: str) -> VideoMeta | None:
    """Title, duration and chapters from the Data API, or None if no key is set or it fails."""
    key = get_settings().youtube_api_key
    if not key:
        return None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(
                f"{API}/videos", params={"part": "snippet,contentDetails", "id": youtube_video_id, "key": key}
            )
            resp.raise_for_status()
            items = resp.json().get("items", [])
    except httpx.HTTPError:
        return None
    return _to_video_meta(youtube_video_id, items[0]) if items else None
