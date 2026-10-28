"""Chapter-wise video summary: map (one call per chapter/section) then reduce
(overview + takeaways). Cached per video in the summaries table."""

import asyncio

from langchain_core.messages import HumanMessage, SystemMessage
from psycopg.types.json import Jsonb

from app import db
from app.config import get_settings
from app.rag import llm as llms
from app.rag.prompts import SUMMARY_MAP_SYSTEM, SUMMARY_REDUCE_SYSTEM
from app.rag.retrieval import fmt_time

MAX_SECTION_CHARS = 12_000
MAX_SECTIONS = 15


class SummaryUnavailable(Exception):
    pass


async def get_cached(video_id: str) -> dict | None:
    row = await db.fetch_one("select content from summaries where video_id = %s", (video_id,))
    return row["content"] if row else None


def _sections(video: dict, lines: list[tuple[float, str]]) -> list[dict]:
    duration = max(video["duration_s"] or 0, int(lines[-1][0]) + 1)
    chapters = video["chapters"] or []
    if chapters:
        bounds = [(c["title"], c["start_s"]) for c in chapters]
    else:
        n = max(1, min(MAX_SECTIONS, round(duration / 360)))
        step = duration / n
        bounds = [(None, int(i * step)) for i in range(n)]
    sections = []
    for i, (title, start) in enumerate(bounds):
        end = bounds[i + 1][1] if i + 1 < len(bounds) else duration
        sec_lines = [(t, txt) for t, txt in lines if start <= t < end]
        if sec_lines:
            sections.append({"title": title, "start_s": start, "end_s": end, "lines": sec_lines})
    return sections


def _section_text(lines: list[tuple[float, str]]) -> str:
    rendered = [f"[@{int(t)}] {txt}" for t, txt in lines]
    total = sum(len(r) + 1 for r in rendered)
    if total > MAX_SECTION_CHARS:
        # Evenly sample lines to stay inside the token budget.
        keep = max(1, int(len(rendered) * MAX_SECTION_CHARS / total))
        stride = len(rendered) / keep
        rendered = [rendered[int(i * stride)] for i in range(keep)]
    return "\n".join(rendered)


async def _map_section(section: dict, sem: asyncio.Semaphore) -> dict:
    prompt = (
        (f"Chapter title: {section['title']}\n" if section["title"] else "")
        + f"Section {fmt_time(section['start_s'])}-{fmt_time(section['end_s'])}\n\n"
        + _section_text(section["lines"])
    )
    async with sem:
        data = await llms.ajson(llms.map_llm(), [SystemMessage(SUMMARY_MAP_SYSTEM), HumanMessage(prompt)])
    points = []
    for p in data.get("points", [])[:6]:
        text = str(p.get("text", "")).strip()
        if not text:
            continue
        try:
            t = int(p.get("t", section["start_s"]))
        except (TypeError, ValueError):
            t = section["start_s"]
        t = min(max(t, section["start_s"]), section["end_s"])  # never point outside the section
        points.append({"text": text, "t": t})
    return {
        "title": section["title"] or str(data.get("title") or f"Part at {fmt_time(section['start_s'])}"),
        "start_s": section["start_s"],
        "end_s": section["end_s"],
        "points": points,
    }


async def generate_summary(video_id: str) -> dict:
    video = await db.fetch_one("select * from videos where id = %s", (video_id,))
    if video is None:
        raise SummaryUnavailable("Video not found")
    if video["status"] != "ready":
        raise SummaryUnavailable("This video isn't indexed yet")
    chunks = await db.fetch_all(
        "select segments from chunks where video_id = %s order by start_s", (video_id,)
    )
    seen: dict[int, str] = {}
    for c in chunks:
        for start, text in c["segments"]:
            seen.setdefault(int(float(start) * 10), text)
    lines = [(k / 10, v) for k, v in sorted(seen.items())]
    if not lines:
        raise SummaryUnavailable("No transcript for this video")

    sem = asyncio.Semaphore(2)  # stay friendly with Groq per-minute limits
    chapters = await asyncio.gather(*[_map_section(s, sem) for s in _sections(video, lines)])

    outline = "\n".join(
        f"{c['title']} ({fmt_time(c['start_s'])}): " + " ".join(p["text"] for p in c["points"]) for c in chapters
    )
    reduce_llm = llms._make(get_settings().groq_answer_model, 0.2, get_settings().summary_max_tokens, json_mode=True)
    reduced = await llms.ajson(
        reduce_llm,
        [SystemMessage(SUMMARY_REDUCE_SYSTEM), HumanMessage(f'Video title: {video["title"]}\n\n{outline}')],
    )
    content = {
        "video_id": str(video_id),
        "title": video["title"],
        "overview": str(reduced.get("overview", "")),
        "key_takeaways": [str(x) for x in reduced.get("key_takeaways", [])][:6],
        "has_youtube_chapters": bool(video["chapters"]),
        "chapters": list(chapters),
    }
    await db.execute(
        """insert into summaries (video_id, content, model) values (%s, %s, %s)
           on conflict (video_id) do update set content = excluded.content, model = excluded.model,
             created_at = now()""",
        (video_id, Jsonb(content), get_settings().groq_answer_model),
    )
    return content


def summary_to_markdown(summary: dict, position: int) -> str:
    """Render a summary with citation tokens so the chat can show timestamp chips."""
    out = [summary.get("overview", "")]
    for ch in summary["chapters"]:
        out.append(f"\n**{ch['title']}** [v{position}@{int(ch['start_s'])}]")
        out += [f"- {p['text']} [v{position}@{p['t']}]" for p in ch["points"]]
    return "\n".join(out).strip()
