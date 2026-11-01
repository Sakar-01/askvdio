"""Evaluation harness.

    python -m eval.run                         # default config only
    python -m eval.run --experiments all --judge
    python -m eval.run --experiments retrieval,merge --limit 10

Reads eval/testset.json (see testset.example.json) and writes eval/results.md.
Experiments:
  retrieval  vector vs keyword vs hybrid
  merge      with vs without adjacent-chunk merging
  verify     with vs without the citation verification node
  chunks     30 s / 60 s / 90 s fixed windows vs chapter/topic-bounded (re-indexes shadow copies)
"""

import argparse
import asyncio
import json
import re
import statistics
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from langchain_core.messages import HumanMessage, SystemMessage

from app import db
from app.config import get_settings
from app.rag import llm as llms
from app.rag.citations import CITATION
from app.rag.graph import answer_question
from app.rag.retrieval import retrieve
from app.services.chunking import Segment
from app.services.indexing import index_video

HERE = Path(__file__).parent

JUDGE_SYSTEM = """You grade answers from a video Q&A system. Given the question, a reference \
note describing the correct answer, and the system's answer, return JSON {"correct": true|false}. \
Correct means the answer states the key point(s) of the reference without contradicting it; \
extra detail is fine."""

SUPPORT_SYSTEM = """For each numbered claim, decide if the transcript excerpt next to it supports \
the claim. Return JSON {"supported": [true|false, ...]} in the same order."""


@dataclass
class Experiment:
    name: str
    options: dict = field(default_factory=dict)
    chunk_variant: str | None = None  # None = use the original collection


EXPERIMENTS: dict[str, list[Experiment]] = {
    "default": [Experiment("default (hybrid, merge, verify)")],
    "retrieval": [
        Experiment("vector only", {"mode": "vector"}),
        Experiment("keyword only", {"mode": "keyword"}),
        Experiment("hybrid", {"mode": "hybrid"}),
    ],
    "merge": [
        Experiment("no adjacent merge", {"merge": False}),
        Experiment("adjacent merge", {"merge": True}),
    ],
    "verify": [
        Experiment("no verification", {"verify": False}),
        Experiment("with verification", {"verify": True}),
    ],
    "chunks": [
        Experiment("30 s windows", chunk_variant="30"),
        Experiment("60 s windows", chunk_variant="60"),
        Experiment("90 s windows", chunk_variant="90"),
        Experiment("chapter/topic-bounded 75 s", chunk_variant=None),
    ],
}


async def stored_segments(video_id: str) -> list[Segment]:
    """Rebuild a video's transcript lines from its chunks (the raw transcript isn't kept)."""
    seen: dict[int, str] = {}
    for c in await db.fetch_all("select segments from chunks where video_id = %s order by start_s", (video_id,)):
        for start, text in c["segments"]:
            seen.setdefault(int(float(start) * 10), text)
    starts = sorted(seen)
    return [
        Segment(k / 10, ((starts[i + 1] if i + 1 < len(starts) else k + 50) - k) / 10, seen[k])
        for i, k in enumerate(starts)
    ]


async def shadow_collection(source_id: str, target_s: int) -> str:
    """Copy a collection's videos and re-index them with fixed windows (ignoring chapters)."""
    title = f"[eval {target_s}s] {source_id}"
    existing = await db.fetch_one("select id from collections where title = %s and user_id is null", (title,))
    if existing:
        return str(existing["id"])
    src = await db.fetch_one("select * from collections where id = %s", (source_id,))
    row = await db.fetch_one(
        """insert into collections (user_id, source_url, title, video_count, total_seconds, status, is_demo)
           values (null, %s, %s, %s, %s, 'ready', false) returning id""",
        (src["source_url"], title, src["video_count"], src["total_seconds"]),
    )
    new_id = str(row["id"])
    videos = await db.fetch_all(
        "select * from videos where collection_id = %s and status = 'ready' order by position", (source_id,)
    )
    for v in videos:
        copy = await db.fetch_one(
            """insert into videos (collection_id, youtube_video_id, title, position, duration_s, chapters, status)
               values (%s, %s, %s, %s, %s, '[]'::jsonb, 'pending') returning *""",
            (new_id, v["youtube_video_id"], v["title"], v["position"], v["duration_s"]),
        )
        print(f"  re-indexing {v['title'][:60]} at {target_s}s")
        await index_video(copy, await stored_segments(str(v["id"])), target_s=target_s, bounded=False)
    return new_id


async def resolve_collections(testset: dict, variant: str | None) -> dict[str, str]:
    mapping = dict(testset["collections"])
    if variant is None:
        return mapping
    return {k: await shadow_collection(v, int(variant)) for k, v in mapping.items()}


async def videos_for(collection_id: str) -> list[dict]:
    return await db.fetch_all(
        "select id, position, title, youtube_video_id, duration_s, status from videos where collection_id = %s order by position",
        (collection_id,),
    )


async def judge_correct(q: dict, answer: str) -> bool | None:
    if not q.get("reference"):
        return None
    data = await llms.ajson(
        llms._make(get_settings().groq_answer_model, 0.0, get_settings().answer_max_tokens, json_mode=True),
        [
            SystemMessage(JUDGE_SYSTEM),
            HumanMessage(f"Question: {q['question']}\nReference: {q['reference']}\nAnswer: {answer}"),
        ],
    )
    return bool(data.get("correct"))


async def judge_support(answer: str, sources: list[dict]) -> list[bool]:
    claims = []
    for sentence in re.split(r"(?<=[.!?])\s+", answer):
        for m in CITATION.finditer(sentence):
            pos, t = int(m.group(1)), int(m.group(2))
            src = next((s for s in sources if s["position"] == pos and s["start_s"] - 30 <= t <= s["end_s"] + 30), None)
            claims.append((CITATION.sub("", sentence).strip(), src["text"] if src else ""))
    if not claims:
        return []
    numbered = "\n\n".join(f"{i}. Claim: {c}\n   Excerpt: {e[:600]}" for i, (c, e) in enumerate(claims, 1))
    data = await llms.ajson(
        llms._make(get_settings().groq_answer_model, 0.0, get_settings().answer_max_tokens, json_mode=True),
        [SystemMessage(SUPPORT_SYSTEM), HumanMessage(numbered)],
    )
    out = [bool(x) for x in data.get("supported", [])]
    return (out + [False] * len(claims))[: len(claims)]


async def run_one(q: dict, collection_id: str, videos: list[dict], options: dict, judge: bool) -> dict:
    settings = get_settings()
    absent = q["type"] == "absent"
    pos_by_vid = {str(v["id"]): v["position"] for v in videos}

    # Retrieval metric: correct video in the top 5 chunks
    hit = None
    if not absent:
        passages = await retrieve(collection_id, q["question"], mode=options.get("mode"), top_k=5, merge=False)
        hit = any(p.position == q["video_position"] for p in passages)

    first_token: list[float] = []
    t0 = time.perf_counter()

    async def emit(event: str, _data: dict) -> None:
        if event == "token" and not first_token:
            first_token.append(time.perf_counter() - t0)

    result = await answer_question(
        collection_id, q["question"], videos, options={**options, "skip_route": True}, emit=emit
    )
    total_s = time.perf_counter() - t0
    answer = result.get("answer", "")
    not_covered = bool(result.get("not_covered"))
    citations = result.get("citations", [])

    ts_ok = None
    if not absent:
        times = [c["t"] for c in citations if c.get("position") == q["video_position"]]
        ts_ok = any(abs(t - q["t"]) <= settings.citation_tolerance_s for t in times) if times else False

    tokens = [f"[v{a}@{b}]" for a, b in CITATION.findall(answer)]
    structurally_valid = {c["token"] for c in citations if c.get("video_id") in pos_by_vid}
    valid_count = sum(1 for t in tokens if t in structurally_valid)
    support = await judge_support(answer, result.get("sources", [])) if judge and tokens else []
    if support:
        valid_count = sum(1 for t, s in zip(tokens, support) if t in structurally_valid and s)

    return {
        "id": q["id"],
        "type": q["type"],
        "hit5": hit,
        "timestamp_ok": ts_ok,
        "correct": (await judge_correct(q, answer)) if judge and not absent else None,
        "refused": not_covered,
        "citations": len(tokens),
        "valid_citations": valid_count,
        "ttft_s": first_token[0] if first_token else total_s,
        "answer": answer,
    }


def pct(values: list) -> str:
    vals = [v for v in values if v is not None]
    return f"{100 * sum(vals) / len(vals):.0f}%" if vals else "-"


def summarize(name: str, rows: list[dict]) -> dict:
    answerable = [r for r in rows if r["type"] != "absent"]
    absent = [r for r in rows if r["type"] == "absent"]
    cits = sum(r["citations"] for r in rows)
    return {
        "Experiment": name,
        "Video hit@5": pct([r["hit5"] for r in answerable]),
        "Timestamp ±30s": pct([r["timestamp_ok"] for r in answerable]),
        "Answer correct": pct([r["correct"] for r in answerable]),
        "Citation validity": f"{100 * sum(r['valid_citations'] for r in rows) / cits:.0f}%" if cits else "-",
        "Correct refusal": f"{sum(r['refused'] for r in absent)}/{len(absent)}" if absent else "-",
        "False refusals": str(sum(r["refused"] for r in answerable)),
        "TTFT p50": f"{statistics.median(r['ttft_s'] for r in rows):.2f}s" if rows else "-",
    }


def to_markdown(summaries: list[dict], n: int, judged: bool) -> str:
    cols = list(summaries[0].keys())
    lines = [
        "# Evaluation results",
        "",
        f"_{datetime.now():%Y-%m-%d %H:%M} · {n} questions · answer model `{get_settings().groq_answer_model}`"
        + ("" if judged else " · LLM judge off (run with --judge)") + "_",
        "",
        "Targets: hit@5 ≥ 90% · timestamp ±30 s ≥ 80% · correctness ≥ 85% · citation validity ≥ 95% · "
        "refusal 5/5 · TTFT p50 < 2 s",
        "",
        "| " + " | ".join(cols) + " |",
        "|" + "|".join("---" for _ in cols) + "|",
    ]
    lines += ["| " + " | ".join(s[c] for c in cols) + " |" for s in summaries]
    return "\n".join(lines) + "\n"


async def main(args) -> None:
    testset = json.loads(Path(args.testset).read_text(encoding="utf-8"))
    questions = testset["questions"][: args.limit] if args.limit else testset["questions"]
    names = list(EXPERIMENTS) if args.experiments == "all" else args.experiments.split(",")
    await db.open_pool()
    summaries, details = [], {}
    for group in names:
        for exp in EXPERIMENTS[group]:
            print(f"== {exp.name}")
            mapping = await resolve_collections(testset, exp.chunk_variant)
            video_cache = {cid: await videos_for(cid) for cid in set(mapping.values())}
            rows = []
            for q in questions:
                cid = mapping[q["collection"]]
                try:
                    rows.append(await run_one(q, cid, video_cache[cid], exp.options, args.judge))
                except Exception as exc:  # noqa: BLE001
                    print(f"  {q['id']} failed: {exc}")
                await asyncio.sleep(args.pause)  # be gentle with Groq free-tier limits
            summaries.append(summarize(exp.name, rows))
            details[exp.name] = rows
            print("  ", summaries[-1])
    await db.close_pool()

    out = Path(args.out)
    out.write_text(to_markdown(summaries, len(questions), args.judge), encoding="utf-8")
    out.with_suffix(".json").write_text(json.dumps(details, indent=2, default=str), encoding="utf-8")
    print(f"wrote {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--testset", default=str(HERE / "testset.json"))
    parser.add_argument("--experiments", default="default", help="comma list or 'all': " + ",".join(EXPERIMENTS))
    parser.add_argument("--out", default=str(HERE / "results.md"))
    parser.add_argument("--judge", action="store_true", help="LLM-judge correctness and citation support")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--pause", type=float, default=1.0)
    asyncio.run(main(parser.parse_args()))

