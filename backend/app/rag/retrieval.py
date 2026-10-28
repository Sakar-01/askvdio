"""Hybrid retrieval (pgvector + Postgres full-text, fused with RRF in SQL),
then adjacent-chunk merging so an explanation isn't cut in half."""

import re
from dataclasses import dataclass, field

from app import db
from app.config import get_settings
from app.services.embeddings import aembed_query

_WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9+#.\-]*")
_STOP = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "of", "in", "on", "at", "to", "for",
    "and", "or", "but", "with", "about", "what", "where", "when", "who", "why", "how", "which", "does",
    "do", "did", "can", "could", "would", "should", "i", "you", "he", "she", "it", "we", "they", "this",
    "that", "these", "those", "my", "your", "there", "here", "explain", "explained", "tell", "me",
    "video", "videos", "talk", "talks", "say", "said", "mention", "mentioned", "discuss", "discussed",
}


@dataclass
class Passage:
    video_id: str
    position: int
    youtube_video_id: str
    title: str
    start_s: float
    end_s: float
    chapter: str | None
    segments: list[list] = field(default_factory=list)
    similarity: float = 0.0
    score: float = 0.0
    chunk_ids: list[int] = field(default_factory=list)

    @property
    def text(self) -> str:
        return " ".join(s[1] for s in self.segments)


def keyword_query(text: str) -> str:
    words = [w.strip(".-").lower() for w in _WORD.findall(text)]
    words = [w for w in words if len(w) > 1 and w not in _STOP]
    return " or ".join(dict.fromkeys(words)) or text


async def search(
    collection_id: str, query: str, mode: str | None = None, limit: int | None = None, vec=None
) -> list[dict]:
    settings = get_settings()
    if vec is None:
        vec = await aembed_query(query)
    return await db.fetch_all(
        """select h.*, v.position, v.youtube_video_id, v.title
           from hybrid_search(%s, %s, %s, %s, %s) h
           join videos v on v.id = h.video_id
           order by h.score desc""",
        (
            collection_id,
            vec,
            keyword_query(query),
            limit or settings.retrieval_candidates,
            mode or settings.retrieval_mode,
        ),
    )


def _to_passage(row: dict) -> Passage:
    return Passage(
        video_id=str(row["video_id"]),
        position=row["position"],
        youtube_video_id=row["youtube_video_id"],
        title=row["title"],
        start_s=float(row["start_s"]),
        end_s=float(row["end_s"]),
        chapter=row["chapter"],
        segments=list(row["segments"] or []),
        similarity=float(row["similarity"] or 0),
        score=float(row["score"] or 0),
        chunk_ids=[row["id"]],
    )


def merge_adjacent(passages: list[Passage], gap_s: float = 5.0) -> list[Passage]:
    """Merge overlapping/adjacent passages from the same video; keep best score."""
    by_video: dict[str, list[Passage]] = {}
    for p in passages:
        by_video.setdefault(p.video_id, []).append(p)
    merged: list[Passage] = []
    for group in by_video.values():
        group.sort(key=lambda p: p.start_s)
        cur = group[0]
        for nxt in group[1:]:
            if nxt.start_s <= cur.end_s + gap_s:
                seen = {s[0] for s in cur.segments}
                cur.segments += [s for s in nxt.segments if s[0] not in seen]
                cur.segments.sort(key=lambda s: s[0])
                cur.end_s = max(cur.end_s, nxt.end_s)
                cur.score = max(cur.score, nxt.score)
                cur.similarity = max(cur.similarity, nxt.similarity)
                cur.chunk_ids += nxt.chunk_ids
                if cur.chapter != nxt.chapter and nxt.chapter:
                    cur.chapter = f"{cur.chapter} / {nxt.chapter}" if cur.chapter else nxt.chapter
            else:
                merged.append(cur)
                cur = nxt
        merged.append(cur)
    merged.sort(key=lambda p: p.score, reverse=True)
    return merged


async def retrieve(
    collection_id: str,
    query: str,
    mode: str | None = None,
    top_k: int | None = None,
    merge: bool | None = None,
) -> list[Passage]:
    settings = get_settings()
    rows = await search(collection_id, query, mode)
    passages = [_to_passage(r) for r in rows[: top_k or settings.retrieval_top_k]]
    if merge if merge is not None else settings.merge_adjacent:
        passages = merge_adjacent(passages)
    return passages


def fmt_time(seconds: float) -> str:
    s = int(seconds)
    h, rem = divmod(s, 3600)
    m, sec = divmod(rem, 60)
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m}:{sec:02d}"


def format_context(passages: list[Passage]) -> str:
    blocks = []
    for i, p in enumerate(passages, start=1):
        header = f'### Passage {i} - Video {p.position}: "{p.title}"'
        if p.chapter:
            header += f" - chapter: {p.chapter}"
        header += f" ({fmt_time(p.start_s)}-{fmt_time(p.end_s)})"
        lines = [f"[v{p.position}@{int(s[0])}] {s[1]}" for s in p.segments]
        blocks.append(header + "\n" + "\n".join(lines))
    return "\n\n".join(blocks)
