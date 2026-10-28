import numpy as np
import pytest

from app.rag.citations import drop_invalid, extract, normalize_tokens
from app.rag.retrieval import Passage, keyword_query, merge_adjacent
from app.services.chunking import build_chunks, clean_text, merge_fragments
from app.services.transcripts import Segment
from app.services.youtube import YouTubeError, parse_chapters, parse_iso_duration, parse_youtube_url


@pytest.mark.parametrize(
    "url,kind,id_",
    [
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "video", "dQw4w9WgXcQ"),
        ("https://youtu.be/dQw4w9WgXcQ?t=42", "video", "dQw4w9WgXcQ"),
        ("youtube.com/shorts/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ"),
        ("https://www.youtube.com/playlist?list=PLabc123", "playlist", "PLabc123"),
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123", "playlist", "PLabc123"),
        ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ", "video", "dQw4w9WgXcQ"),
        ("https://m.youtube.com/live/dQw4w9WgXcQ", "video", "dQw4w9WgXcQ"),
    ],
)
def test_parse_url(url, kind, id_):
    parsed = parse_youtube_url(url)
    assert (parsed.kind, parsed.id) == (kind, id_)


def test_parse_url_rejects_other_sites():
    with pytest.raises(YouTubeError):
        parse_youtube_url("https://vimeo.com/123")


def test_iso_duration():
    assert parse_iso_duration("PT1H2M3S") == 3723
    assert parse_iso_duration("PT45S") == 45
    assert parse_iso_duration("P1DT1S") == 86401


def test_chapters():
    desc = "Intro text\n0:00 Intro\n02:15 - Setup\n(10:30) Training loop\n1:02:03 Q&A\nnot a chapter"
    chapters = parse_chapters(desc, 4000)
    assert [(c.title, c.start_s) for c in chapters] == [
        ("Intro", 0), ("Setup", 135), ("Training loop", 630), ("Q&A", 3723)
    ]
    assert parse_chapters("0:00 a\n1:00 b", 300) == []  # fewer than 3
    assert parse_chapters("0:10 a\n1:00 b\n2:00 c", 300) == []  # must start at 0:00


def test_clean_text():
    assert clean_text("[Music] hello &amp; welcome >> to (applause) the show") == "hello & welcome to the show"


def _segments(n, step=3.0):
    return [Segment(i * step, step, f"word{i}" + ("." if i % 4 == 3 else "")) for i in range(n)]


def test_merge_fragments_groups_short_captions():
    units = merge_fragments(_segments(40))
    assert len(units) < 40
    assert all(u.end - u.start <= 15 for u in units)


def test_windows_overlap_and_cover():
    segs = _segments(200)  # 600 s
    chunks = build_chunks(segs, [], None, target_s=75, overlap_s=15, min_s=20)
    assert chunks[0].start_s == 0
    assert chunks[-1].end_s >= 590
    for a, b in zip(chunks, chunks[1:]):
        assert b.start_s < a.end_s  # overlap
        assert b.start_s > a.start_s  # progress
    assert all(c.end_s - c.start_s <= 100 for c in chunks)


def test_windows_never_cross_chapters():
    segs = _segments(200)
    chapters = [{"title": "A", "start_s": 0}, {"title": "B", "start_s": 200}, {"title": "C", "start_s": 400}]
    chunks = build_chunks(segs, chapters, None)
    for c in chunks:
        bound = {"A": (0, 200), "B": (200, 400), "C": (400, 10_000)}[c.chapter]
        # a single caption may straddle the boundary by a few seconds
        assert bound[0] <= c.start_s and c.end_s <= bound[1] + 5


def test_topic_split_runs_with_fake_embedder():
    segs = _segments(300)

    def embed(texts):
        # two clearly different topics: first half vs second half
        return np.array([[1.0, 0.0] if i < len(texts) // 2 else [0.0, 1.0] for i in range(len(texts))])

    chunks = build_chunks(segs, [], embed)
    assert chunks and chunks[-1].end_s >= 890


def _p(pos, start, end, vid="v"):
    return Passage(video_id=f"{vid}{pos}", position=pos, youtube_video_id="yt", title="T",
                   start_s=start, end_s=end, chapter=None, segments=[[start, "x"]])


def test_citation_check_and_drop():
    passages = [_p(3, 700, 780)]
    text = "Gradients flow backwards [v3@754]. Something made up [v9@10]. Mixed [v3@760][v3@5000]."
    cits = {c.token: c.valid for c in extract(text, passages, 30)}
    assert cits == {"[v3@754]": True, "[v9@10]": False, "[v3@760]": True, "[v3@5000]": False}
    cleaned = drop_invalid(text, {"[v9@10]", "[v3@5000]"})
    assert "made up" not in cleaned
    assert "Mixed [v3@760]." in cleaned


def test_normalize_grouped_tokens():
    assert normalize_tokens("x [v1@10, v2@20]") == "x [v1@10][v2@20]"


def test_merge_adjacent():
    merged = merge_adjacent([_p(1, 0, 75), _p(1, 60, 135), _p(2, 0, 75), _p(1, 400, 475)])
    spans = sorted((p.position, p.start_s, p.end_s) for p in merged)
    assert spans == [(1, 0, 135), (1, 400, 475), (2, 0, 75)]


def test_keyword_query():
    assert keyword_query("Where is backpropagation explained?") == "backpropagation"
