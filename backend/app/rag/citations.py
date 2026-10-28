"""Citation tokens look like [v3@754] (video 3, 754 s). The verifier checks that
every cited timestamp lies inside (or within tolerance of) a retrieved passage
from that video, and drops sentences whose citations don't hold up."""

import re
from dataclasses import dataclass

from app.rag.retrieval import Passage

CITATION = re.compile(r"\[v(\d+)@(\d+)\]")
# Models sometimes group tokens: [v3@754, v3@790] or [v3@754; v4@12]
_GROUPED = re.compile(r"\[(v\d+@\d+(?:\s*[,;]\s*v\d+@\d+)+)\]")
# ...or as ranges: [v1@100-v1@160], [v1@100–160], [v1@100 to 160]. Any hyphen or dash, ASCII or Unicode.
_DASHES = "-" + "".join(map(chr, range(0x2010, 0x2016)))
_RANGE = re.compile(rf"\[v(\d+)@(\d+)\s*(?:[{_DASHES}]|to)\s*(?:v(\d+)@)?(\d+)\]")
_SENTENCE = re.compile(r"(?<=[.!?\]])\s+(?=[A-Z0-9*\-\"'(])")


@dataclass
class Citation:
    token: str
    position: int
    t: int
    valid: bool
    video_id: str | None = None
    youtube_video_id: str | None = None
    title: str | None = None


def normalize_tokens(text: str) -> str:
    text = _RANGE.sub(lambda m: f"[v{m[1]}@{m[2]}] [v{m[3] or m[1]}@{m[4]}]", text)
    return _GROUPED.sub(lambda m: "".join(f"[{t.strip()}]" for t in re.split(r"[,;]", m.group(1))), text)


def check(position: int, t: int, passages: list[Passage], tolerance: float) -> Passage | None:
    for p in passages:
        if p.position == position and p.start_s - tolerance <= t <= p.end_s + tolerance:
            return p
    return None


def extract(text: str, passages: list[Passage], tolerance: float) -> list[Citation]:
    out: dict[str, Citation] = {}
    for m in CITATION.finditer(text):
        token, pos, t = m.group(0), int(m.group(1)), int(m.group(2))
        if token in out:
            continue
        p = check(pos, t, passages, tolerance)
        out[token] = Citation(
            token=token,
            position=pos,
            t=t,
            valid=p is not None,
            video_id=p.video_id if p else None,
            youtube_video_id=p.youtube_video_id if p else None,
            title=p.title if p else None,
        )
    return list(out.values())


def drop_invalid(text: str, invalid_tokens: set[str]) -> str:
    """Remove sentences that rely only on invalid citations; strip stray bad tokens."""
    if not invalid_tokens:
        return text
    kept_paragraphs = []
    for para in text.split("\n"):
        kept = []
        for sentence in _SENTENCE.split(para):
            tokens = set(CITATION.findall(sentence))
            tokens = {f"[v{a}@{b}]" for a, b in tokens}
            if tokens and tokens <= invalid_tokens:
                continue
            for tok in tokens & invalid_tokens:
                sentence = sentence.replace(tok, "")
            kept.append(sentence)
        kept_paragraphs.append(" ".join(kept))
    return re.sub(r"\n{3,}", "\n\n", "\n".join(kept_paragraphs)).strip()


def to_json(c: Citation) -> dict:
    return {
        "token": c.token,
        "position": c.position,
        "t": c.t,
        "video_id": c.video_id,
        "youtube_video_id": c.youtube_video_id,
        "title": c.title,
    }
