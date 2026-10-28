from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # Supabase
    supabase_url: str = ""
    database_url: str = ""
    supabase_jwt_secret: str = ""

    # LLM
    groq_api_key: str = ""
    groq_answer_model: str = "openai/gpt-oss-120b"
    groq_router_model: str = "openai/gpt-oss-20b"
    # Output caps keep replies short and stop misuse (e.g. "write me a whole app").
    # gpt-oss counts its reasoning tokens toward these, so reasoning stays "low".
    answer_max_tokens: int = 1200
    router_max_tokens: int = 400
    summary_max_tokens: int = 1200
    llm_reasoning_effort: str = "low"

    # YouTube
    youtube_api_key: str = ""
    transcript_proxy_url: str = ""

    # Embeddings
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    embedding_dim: int = 384

    # Chunking
    chunk_target_s: float = 75.0
    chunk_overlap_s: float = 15.0
    chunk_min_s: float = 20.0
    topic_split: bool = True

    # Retrieval
    retrieval_mode: str = "hybrid"  # hybrid | vector | keyword
    retrieval_candidates: int = 20
    retrieval_top_k: int = 6
    merge_adjacent: bool = True
    # Below this best cosine similarity the question is treated as not covered
    # without asking the grader LLM.
    min_similarity: float = 0.55
    verify_citations: bool = True
    citation_tolerance_s: float = 30.0

    # App
    public_api_url: str = "http://localhost:8000"  # used in MCP auth metadata
    cors_origins: str = "http://localhost:5173"
    run_worker: bool = True
    worker_poll_s: float = 3.0
    demo_rate_limit: str = "3/day"
    # Shared test account shown to users when YouTube blocks indexing; read-only.
    demo_account_email: str = ""
    log_level: str = "INFO"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


# Plan limits from requirement.md. None = unlimited.
PLAN_LIMITS: dict[str, dict[str, int | None]] = {
    "free": {"playlists": 2, "video_hours": 10, "questions": 50, "summaries": 5},
    "pro": {"playlists": 20, "video_hours": 150, "questions": 1000, "summaries": None},
    "creator": {"playlists": 50, "video_hours": 500, "questions": 5000, "summaries": None},
}
