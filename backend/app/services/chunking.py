"""Turn raw caption fragments into searchable chunks.

1. clean: drop [Music]-style tags, merge 2-5 s fragments into sentence-ish units
2. section: split at chapter boundaries; without chapters, split where the
   topic shifts (low embedding similarity between neighbouring ~30 s blocks)
3. window: ~75 s windows with ~15 s overlap that never cross a section boundary
"""

import html
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

import numpy as np

_TAG = re.compile(r"\[[^\]]{1,30}\]|\([^)]{0,20}(music|applause|laughter|laughs|inaudible)[^)]{0,10}\)", re.I)
_SPACES = re.compile(r"\s+")
_SENTENCE_END = re.compile(r"[.!?…]['\"”]?$")


@dataclass
class Segment:
    """One caption line as it arrives from the extension, a pasted transcript or YouTube."""

    start: float
    duration: float
    text: str

    @property
    def end(self) -> float:
        return self.start + self.duration


@dataclass
class Unit:
    start: float
    end: float
    text: str


@dataclass
class Section:
    title: str | None
    units: list[Unit]


@dataclass
class Chunk:
    start_s: float
    end_s: float
    chapter: str | None
    text: str
    segments: list[list] = field(default_factory=list)  # [[start_s, text], ...]


def clean_text(text: str) -> str:
    text = html.unescape(text).replace(">>", " ")
    text = _TAG.sub(" ", text)
    return _SPACES.sub(" ", text).strip()


def merge_fragments(
    segments: Sequence[Segment],
    max_unit_s: float = 12.0,
    min_unit_s: float = 4.0,
    boundaries: Sequence[float] = (),
) -> list[Unit]:
    """Merge caption fragments into units; never merge across a boundary (chapter start)."""
    units: list[Unit] = []
    cur: Unit | None = None
    bounds = sorted(boundaries)
    for seg in segments:
        text = clean_text(seg.text)
        if not text:
            continue
        # Auto captions overlap their durations; clamp end to the next start later.
        if cur is None:
            cur = Unit(seg.start, seg.end, text)
            continue
        length = cur.end - cur.start
        crosses = any(cur.start < b <= seg.start for b in bounds)
        if crosses or length >= max_unit_s or (length >= min_unit_s and _SENTENCE_END.search(cur.text)):
            units.append(cur)
            cur = Unit(seg.start, seg.end, text)
        else:
            cur.text = f"{cur.text} {text}"
            cur.end = max(cur.end, seg.end)
    if cur is not None:
        units.append(cur)
    for a, b in zip(units, units[1:]):
        a.end = min(a.end, b.start) if b.start > a.start else a.end
    return units


def split_by_chapters(units: list[Unit], chapters: Sequence[dict]) -> list[Section]:
    if not chapters:
        return [Section(None, units)]
    starts = [c["start_s"] for c in chapters]
    sections = [Section(c["title"], []) for c in chapters]
    idx = 0
    for u in units:
        while idx + 1 < len(starts) and u.start >= starts[idx + 1]:
            idx += 1
        sections[idx].units.append(u)
    return [s for s in sections if s.units]


def split_by_topic(
    units: list[Unit],
    embed: Callable[[list[str]], np.ndarray],
    block_s: float = 30.0,
    min_section_s: float = 180.0,
) -> list[Section]:
    """Find topic shifts by comparing embeddings of neighbouring ~30 s blocks."""
    blocks: list[list[Unit]] = []
    for u in units:
        if not blocks or blocks[-1][-1].end - blocks[-1][0].start >= block_s:
            blocks.append([u])
        else:
            blocks[-1].append(u)
    if len(blocks) < 6:
        return [Section(None, units)]

    vecs = embed([" ".join(u.text for u in b) for b in blocks])
    vecs = vecs / np.linalg.norm(vecs, axis=1, keepdims=True).clip(min=1e-9)
    # similarity between the 2 blocks before and the 2 blocks after each gap
    sims = []
    for i in range(1, len(blocks)):
        left = vecs[max(0, i - 2) : i].mean(axis=0)
        right = vecs[i : i + 2].mean(axis=0)
        sims.append(float(left @ right / (np.linalg.norm(left) * np.linalg.norm(right) + 1e-9)))
    threshold = float(np.mean(sims) - np.std(sims))

    sections: list[Section] = [Section(None, list(blocks[0]))]
    for i, sim in enumerate(sims, start=1):
        cur = sections[-1]
        long_enough = cur.units[-1].end - cur.units[0].start >= min_section_s
        if sim < threshold and long_enough:
            sections.append(Section(None, list(blocks[i])))
        else:
            cur.units.extend(blocks[i])
    return sections


def window_section(section: Section, target_s: float, overlap_s: float, min_s: float) -> list[Chunk]:
    units = section.units
    chunks: list[Chunk] = []
    i = 0
    while i < len(units):
        j = i
        while j + 1 < len(units) and units[j].end - units[i].start < target_s:
            j += 1
        window = units[i : j + 1]
        chunk = Chunk(
            start_s=round(window[0].start, 2),
            end_s=round(window[-1].end, 2),
            chapter=section.title,
            text=" ".join(u.text for u in window),
            segments=[[round(u.start, 1), u.text] for u in window],
        )
        if chunks and chunk.end_s - chunk.start_s < min_s and j == len(units) - 1:
            # Tiny tail: fold the new units into the previous chunk instead.
            prev = chunks[-1]
            new_units = [u for u in window if u.start >= prev.end_s - 0.01]
            if new_units:
                prev.end_s = round(new_units[-1].end, 2)
                prev.text += " " + " ".join(u.text for u in new_units)
                prev.segments += [[round(u.start, 1), u.text] for u in new_units]
            break
        chunks.append(chunk)
        if j == len(units) - 1:
            break
        # next window starts overlap_s before this one ends, but always advances
        next_start = units[j].end - overlap_s
        k = i + 1
        while k <= j and units[k].start < next_start:
            k += 1
        i = k
    return chunks


def build_chunks(
    segments: Sequence[Segment],
    chapters: Sequence[dict],
    embed: Callable[[list[str]], np.ndarray] | None = None,
    target_s: float = 75.0,
    overlap_s: float = 15.0,
    min_s: float = 20.0,
) -> list[Chunk]:
    units = merge_fragments(segments, boundaries=[c["start_s"] for c in chapters])
    if not units:
        return []
    if chapters:
        sections = split_by_chapters(units, chapters)
    elif embed is not None:
        sections = split_by_topic(units, embed)
    else:
        sections = [Section(None, units)]
    chunks: list[Chunk] = []
    for s in sections:
        chunks.extend(window_section(s, target_s, overlap_s, min_s))
    return chunks
