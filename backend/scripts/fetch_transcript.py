"""Fetch captions with youtube-transcript-api. Developer-only: used by seed_demo.py
on your own machine (YouTube blocks cloud server IPs, so the API never calls this).
Prefers manual English captions, then auto-generated English, then any language
translated to English."""

from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import CouldNotRetrieveTranscript, NoTranscriptFound

from app.services.chunking import Segment


def fetch_transcript(video_id: str) -> list[Segment]:
    """Blocking call. Raises CouldNotRetrieveTranscript (or a subclass) when there are no captions."""
    listing = YouTubeTranscriptApi().list(video_id)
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
            raise CouldNotRetrieveTranscript(video_id)
        first = sorted(available, key=lambda t: t.is_generated)[0]
        transcript = first.translate("en") if first.is_translatable else first
    return [Segment(s.start, s.duration, s.text) for s in transcript.fetch().snippets]
