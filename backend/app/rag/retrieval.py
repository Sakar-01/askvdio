"""Hybrid retrieval (pgvector + Postgres full-text, fused with RRF in SQL),
then adjacent-chunk merging so an explanation isn't cut in half."""

import re
from dataclasses import dataclass, field

from app import db
from app.config import get_settings
from app.services.embeddings import aembed_query

# Letters/digits of any script, plus combining marks (needed for Devanagari and other Indic scripts).
_MARK = f"{chr(0x0300)}-{chr(0x036F)}{chr(0x0900)}-{chr(0x0DFF)}"  # combining diacritics; Indic scripts
_WORD = re.compile(rf"[^\W_](?:[^\W_]|[{_MARK}+#.\-])*")
_STOP = {
    "a", "an", "the", "is", "are", "was", "were", "be", "been", "of", "in", "on", "at", "to", "for",
    "and", "or", "but", "with", "about", "what", "where", "when", "who", "why", "how", "which", "does",
    "do", "did", "can", "could", "would", "should", "i", "you", "he", "she", "it", "we", "they", "this",
    "that", "these", "those", "my", "your", "there", "here", "explain", "explained", "tell", "me",
    "video", "videos", "talk", "talks", "say", "said", "mention", "mentioned", "discuss", "discussed",
    # Hindi filler: present in almost every chunk of a Hindi transcript, so useless for ranking
    "है", "हैं", "था", "थे", "में", "का", "की", "के", "को", "से", "पर", "और", "कि", "यह", "वह", "ये",
    "वो", "इस", "उस", "एक", "भी", "तो", "ही", "क्या", "कहाँ", "कहां", "कैसे", "क्यों", "गया", "गए",
    "किया", "जाता", "जाती", "होता", "होती", "हम", "आप", "वीडियो",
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
    keyword_hit: bool = False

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
        keyword_hit=row["keyword_rank"] is not None,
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
                cur.keyword_hit = cur.keyword_hit or nxt.keyword_hit
                if cur.chapter != nxt.chapter and nxt.chapter:
                    cur.chapter = f"{cur.chapter} / {nxt.chapter}" if cur.chapter else nxt.chapter
            else:
                merged.append(cur)
                cur = nxt
        merged.append(cur)
    merged.sort(key=lambda p: p.score, reverse=True)
    return merged


@dataclass
class TranscriptProfile:
    sample: str  # a short excerpt, so the router can see the spoken language
    non_latin: bool  # e.g. Hindi in Devanagari: the English embedding model can't read it


_profiles: dict[str, TranscriptProfile] = {}


def is_mostly_latin(text: str) -> bool:
    letters = [ch for ch in text if ch.isalpha()]
    return not letters or sum(1 for ch in letters if ch.isascii()) / len(letters) >= 0.5


async def transcript_profile(collection_id: str) -> TranscriptProfile:
    if collection_id not in _profiles:
        row = await db.fetch_one(
            "select string_agg(left(text, 300), ' ') as sample from "
            "(select text from chunks where collection_id = %s order by start_s offset 3 limit 2) t",
            (collection_id,),
        )
        sample = (row or {}).get("sample") or ""
        profile = TranscriptProfile(sample=sample[:400], non_latin=bool(sample) and not is_mostly_latin(sample))
        if not sample:
            return profile  # not indexed yet; don't cache
        _profiles[collection_id] = profile
    return _profiles[collection_id]


def _fuse(*result_sets: list[dict]) -> list[dict]:
    """Combine searches for several phrasings of a query: RRF scores add up per chunk."""
    by_id: dict[int, dict] = {}
    for rows in result_sets:
        for r in rows:
            cur = by_id.get(r["id"])
            if cur is None:
                by_id[r["id"]] = dict(r)
            else:
                cur["score"] = float(cur["score"] or 0) + float(r["score"] or 0)
                cur["similarity"] = max(float(cur["similarity"] or 0), float(r["similarity"] or 0))
                if cur["keyword_rank"] is None:
                    cur["keyword_rank"] = r["keyword_rank"]
    return sorted(by_id.values(), key=lambda r: float(r["score"] or 0), reverse=True)


async def retrieve(
    collection_id: str,
    query: str,
    mode: str | None = None,
    top_k: int | None = None,
    merge: bool | None = None,
    alt_query: str | None = None,
) -> list[Passage]:
    """alt_query: the same question phrased in the transcript's language, for non-English videos."""
    settings = get_settings()
    rows = await search(collection_id, query, mode)
    if alt_query and alt_query.strip() and alt_query.strip() != query.strip():
        rows = _fuse(rows, await search(collection_id, alt_query, mode))
    passages = [_to_passage(r) for r in rows[: top_k or settings.retrieval_top_k]]
    if merge if merge is not None else settings.merge_adjacent:
        passages = merge_adjacent(passages)
    return passages


def best_moment(segments: list, query: str, fallback: float) -> tuple[float, str]:
    """Pick the caption line inside a passage that best matches the query terms."""
    terms = set(keyword_query(query).split(" or "))
    best, best_score = None, 0
    for start, text in segments:
        words = {w.lower() for w in _WORD.findall(text)}
        score = len(terms & words)
        if score > best_score:
            best, best_score = (float(start), text), score
    if best:
        return best
    return fallback, segments[0][1] if segments else ""


def to_sources(passages: list[Passage], query: str = "") -> list[dict]:
    """Passages as JSON for the client: each with the range and the single best moment to jump to."""
    out = []
    for p in passages:
        moment, _line = best_moment(p.segments, query, p.start_s) if query else (p.start_s, "")
        out.append(
            {
                "video_id": p.video_id,
                "youtube_video_id": p.youtube_video_id,
                "position": p.position,
                "title": p.title,
                "chapter": p.chapter,
                "start_s": p.start_s,
                "end_s": p.end_s,
                "moment_s": moment,
                "text": p.text[:700],
            }
        )
    return out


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
