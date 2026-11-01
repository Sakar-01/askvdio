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
    """User-facing error (bad URL, private playlist, API failure)."""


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
    skip_reason: str | None = None


@dataclass
class CollectionMeta:
    kind: str
    youtube_playlist_id: str | None
    title: str
    thumbnail_url: str | None
    videos: list[VideoMeta]

    @property
    def total_seconds(self) -> int:
        return sum(v.duration_s for v in self.videos if not v.skip_reason)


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


async def _get(client: httpx.AsyncClient, path: str, **params) -> dict:
    key = get_settings().youtube_api_key
    if not key:
        raise YouTubeError("YOUTUBE_API_KEY is not configured on the server.")
    resp = await client.get(f"{API}/{path}", params={**params, "key": key})
    if resp.status_code == 404:
        raise YouTubeError("Playlist or video not found. Is it private?")
    if resp.status_code >= 400:
        reason = resp.json().get("error", {}).get("message", resp.text[:200])
        raise YouTubeError(f"YouTube API error: {reason}")
    return resp.json()


async def _videos_details(client: httpx.AsyncClient, ids: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for i in range(0, len(ids), 50):
        data = await _get(client, "videos", part="snippet,contentDetails,status", id=",".join(ids[i : i + 50]))
        for item in data.get("items", []):
            out[item["id"]] = item
    return out


def _to_video_meta(vid: str, item: dict | None, fallback_title: str = "") -> VideoMeta:
    if item is None:
        return VideoMeta(vid, fallback_title or "Unavailable video", 0, None, skip_reason="Video is private or deleted")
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
    if sn.get("liveBroadcastContent") in ("live", "upcoming") or duration == 0:
        meta.skip_reason = "Live or upcoming stream (no replay yet)"
    elif item.get("status", {}).get("privacyStatus") == "private":
        meta.skip_reason = "Video is private"
    return meta


def thumbnail_for(youtube_video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{youtube_video_id}/hqdefault.jpg"


async def fetch_video_meta(youtube_video_id: str) -> VideoMeta | None:
    """Title, duration and chapters from the Data API, or None if no key is set or it fails."""
    if not get_settings().youtube_api_key:
        return None
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            item = (await _videos_details(client, [youtube_video_id])).get(youtube_video_id)
    except (YouTubeError, httpx.HTTPError):
        return None
    return _to_video_meta(youtube_video_id, item) if item else None


async def fetch_collection_meta(url: str, max_videos: int = 500) -> CollectionMeta:
    parsed = parse_youtube_url(url)
    async with httpx.AsyncClient(timeout=20) as client:
        if parsed.kind == "video":
            details = await _videos_details(client, [parsed.id])
            if parsed.id not in details:
                raise YouTubeError("Video not found. It may be private or deleted.")
            v = _to_video_meta(parsed.id, details[parsed.id])
            return CollectionMeta("video", None, v.title, v.thumbnail_url, [v])

        pl = await _get(client, "playlists", part="snippet", id=parsed.id)
        if not pl.get("items"):
            raise YouTubeError("Playlist not found. Is it private?")
        snippet = pl["items"][0]["snippet"]

        entries: list[tuple[str, str]] = []
        token = None
        while len(entries) < max_videos:
            params = {"part": "snippet", "playlistId": parsed.id, "maxResults": 50}
            if token:
                params["pageToken"] = token
            page = await _get(client, "playlistItems", **params)
            for it in page.get("items", []):
                rid = it["snippet"].get("resourceId", {})
                if rid.get("kind") == "youtube#video":
                    entries.append((rid["videoId"], it["snippet"].get("title", "")))
            token = page.get("nextPageToken")
            if not token:
                break

        # Playlists can contain the same video twice; keep first occurrence.
        seen: set[str] = set()
        entries = [e for e in entries[:max_videos] if not (e[0] in seen or seen.add(e[0]))]
        details = await _videos_details(client, [vid for vid, _ in entries])
        videos = [_to_video_meta(vid, details.get(vid), title) for vid, title in entries]
        if not videos:
            raise YouTubeError("This playlist has no videos.")
        return CollectionMeta(
            "playlist",
            parsed.id,
            snippet.get("title", "Untitled playlist"),
            _best_thumb(snippet.get("thumbnails", {})) or videos[0].thumbnail_url,
            videos,
        )
