import pytest
from pydantic import ValidationError

from app.routers.videos import ImportIn
from app.services.transcript_text import TranscriptError, normalize, parse_pasted

YOUTUBE_PANEL = """Intro
0:00
welcome back everyone
0:04
today we cover dynamic programming
1:02:03
and that's the end
"""


def test_parse_youtube_panel_copy():
    segs = parse_pasted(YOUTUBE_PANEL)
    assert [(s.start, s.text) for s in segs] == [
        (0, "welcome back everyone"),
        (4, "today we cover dynamic programming"),
        (3723, "and that's the end"),
    ]
    assert segs[0].duration == 4


def test_parse_inline_and_accessibility_labels():
    text = "0:00 hello there\n2 seconds\n0:02 general kenobi\n0:05\n3 seconds\nyou are a bold one\nwith a second line"
    segs = parse_pasted(text)
    assert [(s.start, s.text) for s in segs] == [
        (0, "hello there"),
        (2, "general kenobi"),
        (5, "you are a bold one with a second line"),
    ]


def test_parse_srt():
    text = (
        "1\n00:00:01,000 --> 00:00:03,000\nfirst\n\n2\n00:00:03,500 --> 00:00:05,000\n<i>second</i>\n\n"
        "3\n00:01:00.000 --> 00:01:02.000\nthird"
    )
    segs = parse_pasted(text)
    assert [(s.start, s.text) for s in segs] == [(1.0, "first"), (3.5, "second"), (60.0, "third")]


def test_parse_rejects_text_without_timestamps():
    with pytest.raises(TranscriptError):
        parse_pasted("just some notes\nwith no times at all")


def test_normalize_sorts_dedupes_and_sets_durations():
    segs = normalize([(10, "b"), (0, " a  "), (10, "b"), (5, ""), (20, "c")])
    assert [(s.start, s.text, s.duration) for s in segs] == [(0, "a", 10), (10, "b", 10), (20, "c", 5)]


def test_import_accepts_url_as_video_id():
    body = ImportIn(video_id="https://youtu.be/dQw4w9WgXcQ?t=3", segments=[{"start": 0, "text": "hi"}])
    assert body.video_id == "dQw4w9WgXcQ"
    with pytest.raises(ValidationError):
        ImportIn(video_id="not a video", segments=[])
    with pytest.raises(ValidationError):
        ImportIn(video_id="dQw4w9WgXcQ", segments=[], playlist={"id": "bad id!"})
