"""Turn transcripts that arrive from the browser into clean, ordered segments.

Two inputs: the extension's JSON segments, and text pasted from YouTube's
"Show transcript" panel (also accepts .srt / .vtt captions)."""

import re
from collections.abc import Iterable

from app.services.chunking import Segment

MAX_SEGMENTS = 20_000
MAX_CHARS = 600_000  # ~2 hours of fast speech is ~150k characters

_TS = r"(?:\d{1,2}:)?\d{1,2}:\d{2}"
_TS_ONLY = re.compile(rf"^\[?\(?({_TS})\)?\]?$")
_TS_AND_TEXT = re.compile(rf"^\[?\(?({_TS})\)?\]?\s+(.+)$")
# SRT / VTT cue timing: 00:01:02,500 --> 00:01:05,000
_CUE = re.compile(r"^(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->")
# Screen-reader labels YouTube puts next to timestamps when copied ("2 minutes, 5 seconds")
_DURATION_LABEL = re.compile(r"^(\d+\s+(hours?|minutes?|seconds?),?\s*)+$", re.I)


class TranscriptError(ValueError):
    """User-facing problem with a transcript."""


def ts_to_seconds(ts: str) -> int:
    total = 0
    for part in ts.split(":"):
        total = total * 60 + int(part)
    return total


def normalize(items: Iterable[tuple[float, str]]) -> list[Segment]:
    """Sort, drop empty lines and exact repeats, and derive each line's duration from the next start."""
    rows: list[tuple[float, str]] = []
    seen: set[tuple[float, str]] = set()
    for start, text in items:
        text = " ".join(str(text).split())
        key = (round(float(start), 1), text)
        if not text or start < 0 or key in seen:
            continue
        seen.add(key)
        rows.append((float(start), text))
    rows.sort(key=lambda r: r[0])
    if len(rows) > MAX_SEGMENTS or sum(len(t) for _, t in rows) > MAX_CHARS:
        raise TranscriptError("This transcript is too long. Videos up to 2 hours are supported on the free version.")
    segments = []
    for i, (start, text) in enumerate(rows):
        nxt = rows[i + 1][0] if i + 1 < len(rows) else start + 5.0
        segments.append(Segment(start, max(0.5, min(nxt - start, 30.0)), text))
    return segments


def parse_pasted(text: str) -> list[Segment]:
    """Parse the text copied from YouTube's transcript panel.

    Handles a timestamp on its own line followed by text ("0:05\\nhello"), a timestamp
    and text on one line ("0:05 hello"), and SRT/VTT cue timings. Chapter headings and
    other lines before the first timestamp are ignored."""
    items: list[tuple[float, str]] = []
    current: float | None = None
    buffer: list[str] = []

    def flush() -> None:
        if current is not None and buffer:
            items.append((current, " ".join(buffer)))
        buffer.clear()

    for raw in text.replace("\r\n", "\n").split("\n"):
        line = raw.strip()
        if not line or line.upper() == "WEBVTT" or line.isdigit() or _DURATION_LABEL.match(line):
            continue
        cue = _CUE.match(line)
        if cue:
            flush()
            h, m, s = int((cue.group(1) or "0:")[:-1]), int(cue.group(2)), int(cue.group(3))
            current = h * 3600 + m * 60 + s + int(cue.group(4).ljust(3, "0")) / 1000
            continue
        only = _TS_ONLY.match(line)
        if only:
            flush()
            current = ts_to_seconds(only.group(1))
            continue
        both = _TS_AND_TEXT.match(line)
        if both:
            flush()
            current = ts_to_seconds(both.group(1))
            buffer.append(both.group(2))
            continue
        if current is not None:
            buffer.append(re.sub(r"<[^>]+>", "", line))  # VTT inline tags
    flush()
    segments = normalize(items)
    if len(segments) < 3:
        raise TranscriptError(
            "Couldn't find timestamps in that text. In YouTube, open \"Show transcript\" under the video, "
            "keep timestamps on, select all lines and copy them."
        )
    return segments
