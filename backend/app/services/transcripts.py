"""Fetch timestamped captions. Prefers manual English captions, then
auto-generated English, then any language translated to English."""

from dataclasses import dataclass

from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import (
    CouldNotRetrieveTranscript,
    IpBlocked,
    NoTranscriptFound,
    PoTokenRequired,
    RequestBlocked,
    TranscriptsDisabled,
    VideoUnavailable,
    YouTubeRequestFailed,
)
from youtube_transcript_api.proxies import GenericProxyConfig

from app.config import get_settings

# Errors YouTube returns when it refuses requests from a server IP (common on cloud hosts).
_BLOCKED = (RequestBlocked, IpBlocked, PoTokenRequired, YouTubeRequestFailed)

# Stored as the video's skip_reason; the API matches on it to tell the UI indexing was blocked.
BLOCKED_REASON = "YouTube blocked the caption request from this server"


@dataclass
class Segment:
    start: float
    duration: float
    text: str

    @property
    def end(self) -> float:
        return self.start + self.duration


class TranscriptUnavailable(Exception):
    """Video can't be indexed; message is shown to the user as skip_reason."""


class TranscriptBlocked(Exception):
    """YouTube refused the request (usually cloud IP blocking). Retryable."""


def _client() -> YouTubeTranscriptApi:
    proxy = get_settings().transcript_proxy_url
    if proxy:
        return YouTubeTranscriptApi(proxy_config=GenericProxyConfig(http_url=proxy, https_url=proxy))
    return YouTubeTranscriptApi()


def fetch_transcript(video_id: str) -> tuple[list[Segment], str]:
    """Blocking call; run in a thread. Returns (segments, language_code)."""
    try:
        listing = _client().list(video_id)
        transcript = None
        for finder in (listing.find_manually_created_transcript, listing.find_generated_transcript):
            try:
                transcript = finder(["en", "en-US", "en-GB", "en-IN"])
                break
            except NoTranscriptFound:
                continue
        if transcript is None:
            available = list(listing)
            if not available:
                raise TranscriptUnavailable("No captions available")
            first = sorted(available, key=lambda t: t.is_generated)[0]
            transcript = first.translate("en") if first.is_translatable else first
        fetched = transcript.fetch()
        segments = [Segment(s.start, s.duration, s.text) for s in fetched.snippets]
        if not segments:
            raise TranscriptUnavailable("Captions are empty")
        return segments, transcript.language_code
    except TranscriptsDisabled as exc:
        raise TranscriptUnavailable("Captions are disabled for this video") from exc
    except VideoUnavailable as exc:
        raise TranscriptUnavailable("Video is unavailable") from exc
    except NoTranscriptFound as exc:
        raise TranscriptUnavailable("No captions available") from exc
    except _BLOCKED as exc:
        raise TranscriptBlocked(BLOCKED_REASON) from exc
    except CouldNotRetrieveTranscript as exc:
        raise TranscriptUnavailable(f"Captions could not be fetched ({type(exc).__name__})") from exc
