"""Query graph:

    route ──qa──► retrieve ─► grade ──relevant──► generate ─► verify ──ok──► finalize
      │                          │                              │
      │                          └──nothing relevant──► not_covered ─► finalize
      │                                                         │
      │                          retrieve ◄── rewrite ◄─bad citations (once)
      ├──summary──► summary ─► finalize
      ├──chitchat─► chitchat ─► finalize
      └──off_topic─► off_topic ─► finalize   (fixed reply, no LLM call)

Matching moments are sent to the client as soon as retrieval finishes, then answer
tokens stream while generating; if verification changes the answer, the final event
carries the corrected text that replaces the stream.

search_moments() is the search-only mode used when AI answers are paused: the same
retrieval with no Groq calls.
"""

import re
import time
from collections.abc import Awaitable, Callable
from typing import Any, TypedDict

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, StateGraph

from app.config import get_settings
from app.rag import citations as cit
from app.rag import llm as llms
from app.rag.prompts import (
    ANSWER_SYSTEM,
    GRADER_SYSTEM,
    REWRITE_SYSTEM,
    ROUTER_SYSTEM,
    ROUTER_TRANSCRIPT_HINT,
)
from app.rag.retrieval import (
    Passage,
    format_context,
    is_mostly_latin,
    keyword_query,
    retrieve,
    to_sources,
    transcript_profile,
)
from app.rag.summarize import SummaryUnavailable, generate_summary, get_cached, summary_to_markdown

Emit = Callable[[str, dict], Awaitable[None]]


class QAState(TypedDict, total=False):
    collection_id: str
    question: str
    history: list[dict]
    videos: list[dict]  # [{id, position, title, youtube_video_id, duration_s, status}]
    selected_video_id: str | None
    intent: str
    query: str
    transcript_query: str  # query in the transcript's language (non-Latin transcripts only)
    video_number: int | None
    candidates: list[Passage]  # everything retrieved (for "closest topic")
    passages: list[Passage]  # what the answer is grounded in
    answer: str
    citations: list[dict]
    sources: list[dict]
    not_covered: bool
    closest_topic: str
    attempts: int
    tokens: int
    timings: dict


def _emit(config: RunnableConfig) -> Emit:
    fn = (config.get("configurable") or {}).get("emit")

    async def noop(_e: str, _d: dict) -> None:
        return None

    return fn or noop


def _opts(config: RunnableConfig) -> dict[str, Any]:
    return (config.get("configurable") or {}).get("options") or {}


def _history_text(history: list[dict], limit: int = 6) -> str:
    return "\n".join(f"{m['role']}: {m['content'][:500]}" for m in history[-limit:])


def _keywords(value: Any) -> str:
    words = value if isinstance(value, list) else str(value or "").split()
    return " ".join(str(w).strip() for w in words[:8] if str(w).strip())


async def route(state: QAState, config: RunnableConfig) -> QAState:
    if _opts(config).get("skip_route"):
        return {"intent": "qa", "query": state["question"], "video_number": None}
    await _emit(config)("status", {"stage": "routing", "text": "Understanding your question"})
    prompt = f"Conversation so far:\n{_history_text(state.get('history', [])) or '(none)'}\n\nLatest message: {state['question']}"
    profile = await transcript_profile(state["collection_id"])
    system = ROUTER_SYSTEM + (ROUTER_TRANSCRIPT_HINT.format(sample=profile.sample) if profile.non_latin else "")
    data = await llms.ajson(llms.router_llm(), [SystemMessage(system), HumanMessage(prompt)])
    intent = data.get("intent") if data.get("intent") in ("qa", "summary", "chitchat", "off_topic") else "qa"
    num = data.get("video_number")
    return {
        "intent": intent,
        "query": str(data.get("query") or state["question"]),
        "transcript_query": _keywords(data.get("transcript_keywords")) if profile.non_latin else "",
        "video_number": int(num) if isinstance(num, (int, float)) else None,
    }


async def retrieve_node(state: QAState, config: RunnableConfig) -> QAState:
    opts = _opts(config)
    n = sum(1 for v in state.get("videos", []) if v.get("status") == "ready")
    await _emit(config)(
        "status", {"stage": "retrieving", "text": f"Searching {n} video{'s' if n != 1 else ''}"}
    )
    t0 = time.perf_counter()
    profile = await transcript_profile(state["collection_id"])
    # English embeddings can't read non-Latin transcripts, so search those by keyword only.
    mode = opts.get("mode") or ("keyword" if profile.non_latin else None)
    kwargs = {"top_k": opts.get("top_k"), "merge": opts.get("merge"), "alt_query": state.get("transcript_query")}
    passages = await retrieve(state["collection_id"], state["query"], mode=mode, **kwargs)
    if not passages and mode == "keyword":
        # Nothing matched by keyword; still fetch the nearest chunks so "closest topic" has something.
        passages = await retrieve(state["collection_id"], state["query"], mode="hybrid", **kwargs)
    timings = {**state.get("timings", {}), "retrieve_ms": int((time.perf_counter() - t0) * 1000)}
    relevant = _likely_relevant(passages)
    if relevant and state.get("attempts", 0) == 0:
        await _emit(config)("moments", {"sources": to_sources(relevant, state["question"])})
    return {"candidates": passages, "passages": passages, "timings": timings}


def _likely_relevant(passages: list[Passage]) -> list[Passage]:
    threshold = get_settings().min_similarity
    return [p for p in passages if p.similarity >= threshold or p.keyword_hit]


_NOT_A_TOPIC = re.compile(r"\b(not|no|none|missing|excerpts?|passages?|provided|transcripts?)\b", re.I)


def _clean_topic(topic: str) -> str:
    """The grader sometimes writes a note ("X not present in the excerpts") instead of a topic."""
    topic = topic.strip().strip(".\"'")
    if not topic or len(topic.split()) > 8 or _NOT_A_TOPIC.search(topic):
        return ""
    return topic


async def grade(state: QAState, config: RunnableConfig) -> QAState:
    passages = state.get("passages", [])
    if not _likely_relevant(passages):
        return {"not_covered": True, "passages": []}
    if _opts(config).get("skip_grade"):
        return {"not_covered": False}
    if (await transcript_profile(state["collection_id"])).non_latin:
        # The small grader model is unreliable on non-Latin transcripts (e.g. Hindi); the answer model
        # reads them better and replies NOT_COVERED itself when the passages don't answer the question.
        return {"not_covered": False}
    numbered = "\n\n".join(f"[{i}] (Video {p.position}) {p.text[:1200]}" for i, p in enumerate(passages, 1))
    data = await llms.ajson(
        llms.router_llm(),
        [SystemMessage(GRADER_SYSTEM), HumanMessage(f"Question: {state['query']}\n\nPassages:\n{numbered}")],
    )
    keep = {int(i) for i in data.get("relevant", []) if str(i).isdigit()}
    relevant = [p for i, p in enumerate(passages, 1) if i in keep]
    closest = _clean_topic(str(data.get("closest_topic") or ""))
    if not relevant:
        return {"not_covered": True, "passages": [], "closest_topic": closest}
    return {"not_covered": False, "passages": relevant, "closest_topic": closest}


async def generate(state: QAState, config: RunnableConfig) -> QAState:
    emit = _emit(config)
    await emit("status", {"stage": "generating", "text": "Writing answer"})
    history = []
    for m in state.get("history", [])[-4:]:
        history.append(HumanMessage(m["content"]) if m["role"] == "user" else AIMessage(m["content"]))
    messages = [
        SystemMessage(ANSWER_SYSTEM),
        *history,
        HumanMessage(
            f"Video excerpts:\n\n{format_context(state['passages'])}\n\nQuestion: {state['question']}\n\n"
            # Stated in code: with a non-English video the model otherwise drifts into the video's language.
            + (
                "(Write your answer in English, even though the video is in another language.)"
                if is_mostly_latin(state["question"]) and (await transcript_profile(state["collection_id"])).non_latin
                else "(Write your answer in the same language as the question above.)"
            )
        ),
    ]
    text, buffer, streaming, total = "", "", None, None
    t0 = time.perf_counter()
    first_token_ms = None
    async for chunk in llms.answer_llm().astream(messages):
        total = chunk if total is None else total + chunk
        piece = str(chunk.content)
        if not piece:
            continue
        if first_token_ms is None:
            first_token_ms = int((time.perf_counter() - t0) * 1000)
        text += piece
        if streaming is None:
            # Hold back the first few characters so a NOT_COVERED reply never streams.
            buffer += piece
            if len(buffer) >= 12:
                streaming = not buffer.lstrip().startswith("NOT_COVERED")
                if streaming:
                    await emit("token", {"text": buffer})
        elif streaming:
            await emit("token", {"text": piece})
    if streaming is None and buffer and not buffer.lstrip().startswith("NOT_COVERED"):
        await emit("token", {"text": buffer})
    timings = {**state.get("timings", {}), "llm_first_token_ms": first_token_ms}
    return {
        "answer": text.strip(),
        "tokens": state.get("tokens", 0) + (llms.token_usage(total) if total else len(text) // 4),
        "timings": timings,
    }


async def verify(state: QAState, config: RunnableConfig) -> QAState:
    text = cit.normalize_tokens(state["answer"])
    if text.lstrip().startswith("NOT_COVERED"):
        closest = _clean_topic(text.split(":", 1)[1].split("\n")[0] if ":" in text else "")
        if not closest:
            closest = state.get("closest_topic", "")
        return {"not_covered": True, "closest_topic": closest, "answer": ""}

    settings = get_settings()
    found = cit.extract(text, state["passages"], settings.citation_tolerance_s)
    if not (_opts(config).get("verify", settings.verify_citations)):
        return {"answer": text, "citations": [cit.to_json(c) for c in found]}

    invalid = {c.token for c in found if not c.valid}
    valid = [c for c in found if c.valid]
    if (invalid or not valid) and state.get("attempts", 0) == 0:
        await _emit(config)("reset", {"reason": "citation_check_failed"})
        return {"attempts": 1, "answer": ""}
    text = cit.drop_invalid(text, invalid)
    if not valid or not text:
        return {"not_covered": True, "answer": ""}
    return {"answer": text, "citations": [cit.to_json(c) for c in valid]}


def after_verify(state: QAState) -> str:
    if state.get("not_covered"):
        return "not_covered"
    if not state.get("answer") and state.get("attempts", 0) == 1:
        return "rewrite"
    return "finalize"


async def rewrite(state: QAState, config: RunnableConfig) -> QAState:
    await _emit(config)("status", {"stage": "retrying", "text": "Double-checking timestamps"})
    data = await llms.ajson(
        llms.router_llm(), [SystemMessage(REWRITE_SYSTEM), HumanMessage(f"Query: {state['query']}")]
    )
    return {"query": str(data.get("query") or state["query"])}


def _echoes_question(topic: str, question: str) -> bool:
    words = {w for w in keyword_query(topic).split(" or ") if w}
    asked = set(keyword_query(question).split(" or "))
    return bool(words) and len(words & asked) / len(words) >= 0.5


async def not_covered(state: QAState, config: RunnableConfig) -> QAState:
    scope = "playlist" if len(state.get("videos", [])) > 1 else "video"
    text = f"This isn't covered in this {scope}."
    citations: list[dict] = []
    candidates = state.get("candidates", [])
    closest = state.get("closest_topic", "").strip().rstrip(".")
    if _echoes_question(closest, f"{state.get('question', '')} {state.get('query', '')}"):
        closest = ""  # "closest topic: Kubernetes" for a Kubernetes question wrongly suggests it is covered
    if closest and candidates:
        top = candidates[0]
        token = f"[v{top.position}@{int(top.start_s)}]"
        text += f" The closest topic I found is **{closest}** in Video {top.position} {token}."
        citations = [cit.to_json(c) for c in cit.extract(token, [top], 1)]
    return {"answer": text, "citations": citations, "not_covered": True, "passages": candidates[:1]}


async def summary(state: QAState, config: RunnableConfig) -> QAState:
    videos = state.get("videos", [])
    video = None
    if state.get("video_number"):
        video = next((v for v in videos if v["position"] == state["video_number"]), None)
    if video is None and state.get("selected_video_id"):
        video = next((v for v in videos if str(v["id"]) == state["selected_video_id"]), None)
    if video is None and len(videos) == 1:
        video = videos[0]
    if video is None:
        return {"answer": "Which video should I summarize? Select one in the list, or open the **Summary** tab."}

    await _emit(config)("status", {"stage": "summarizing", "text": f"Summarizing Video {video['position']}"})
    try:
        content = await get_cached(str(video["id"])) or await generate_summary(str(video["id"]))
    except SummaryUnavailable as exc:
        return {"answer": f"I can't summarize that video yet: {exc}."}
    text = summary_to_markdown(content, video["position"])
    whole = Passage(
        video_id=str(video["id"]),
        position=video["position"],
        youtube_video_id=video["youtube_video_id"],
        title=video["title"],
        start_s=0,
        end_s=float(video["duration_s"] or 10**6),
        chapter=None,
    )
    found = cit.extract(text, [whole], 5)
    return {"answer": text, "citations": [cit.to_json(c) for c in found if c.valid]}


async def chitchat(state: QAState, config: RunnableConfig) -> QAState:
    return {
        "answer": "I answer questions about the videos in this collection, with timestamps you can click. "
        "Try asking where a topic is explained, or ask me to summarize a video."
    }


async def off_topic(state: QAState, config: RunnableConfig) -> QAState:
    return {
        "answer": "I can only answer questions about what's in these videos, so I can't write code, essays "
        "or other content for you. Try asking where a topic is explained, or what the video says about it."
    }


async def finalize(state: QAState, config: RunnableConfig) -> QAState:
    cited = {c["video_id"] for c in state.get("citations", [])}
    passages = state.get("passages", [])
    ordered = [p for p in passages if p.video_id in cited] + [p for p in passages if p.video_id not in cited]
    return {"sources": to_sources(ordered, state.get("question", ""))}


def build_graph():
    g = StateGraph(QAState)
    g.add_node("route", route)
    g.add_node("retrieve", retrieve_node)
    g.add_node("grade", grade)
    g.add_node("generate", generate)
    g.add_node("verify", verify)
    g.add_node("rewrite", rewrite)
    g.add_node("not_covered", not_covered)
    g.add_node("summary", summary)
    g.add_node("chitchat", chitchat)
    g.add_node("off_topic", off_topic)
    g.add_node("finalize", finalize)

    g.set_entry_point("route")
    g.add_conditional_edges(
        "route",
        lambda s: s["intent"],
        {"qa": "retrieve", "summary": "summary", "chitchat": "chitchat", "off_topic": "off_topic"},
    )
    g.add_edge("retrieve", "grade")
    g.add_conditional_edges("grade", lambda s: "not_covered" if s.get("not_covered") else "generate")
    g.add_edge("generate", "verify")
    g.add_conditional_edges("verify", after_verify)
    g.add_edge("rewrite", "retrieve")
    g.add_edge("not_covered", "finalize")
    g.add_edge("summary", "finalize")
    g.add_edge("chitchat", "finalize")
    g.add_edge("off_topic", "finalize")
    g.add_edge("finalize", END)
    return g.compile()


_graph = None


def get_graph():
    global _graph
    if _graph is None:
        _graph = build_graph()
    return _graph


async def answer_question(
    collection_id: str,
    question: str,
    videos: list[dict],
    history: list[dict] | None = None,
    selected_video_id: str | None = None,
    emit: Emit | None = None,
    options: dict | None = None,
) -> QAState:
    state: QAState = {
        "collection_id": collection_id,
        "question": question,
        "history": history or [],
        "videos": videos,
        "selected_video_id": selected_video_id,
        "attempts": 0,
        "tokens": 0,
        "not_covered": False,
        "citations": [],
        "timings": {},
    }
    config: RunnableConfig = {"configurable": {"emit": emit, "options": options or {}}, "recursion_limit": 20}
    return await get_graph().ainvoke(state, config)


async def search_moments(collection_id: str, question: str, videos: list[dict]) -> QAState:
    """Search-only answer: matching moments with snippets, no LLM call."""
    profile = await transcript_profile(collection_id)
    passages = await retrieve(collection_id, question, mode="keyword" if profile.non_latin else None, top_k=5)
    relevant = _likely_relevant(passages)
    return {
        "answer": "",
        "citations": [],
        "sources": to_sources(relevant, question),
        "not_covered": not relevant,
        "tokens": 0,
    }
