from functools import lru_cache

from pydantic import AliasChoices, Field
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

    # YouTube Data API (optional): fills in title, duration and chapters for pasted
    # transcripts and playlist details. The server never requests pages from YouTube.
    youtube_api_key: str = ""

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

    # Free limits (days run midnight to midnight IST)
    max_video_seconds: int = 2 * 3600
    videos_per_day: int = 5
    playlist_max_videos: int = 10
    video_ttl_days: int = 2
    user_ai_answers_per_day: int = 30
    guest_ai_answers_per_day: int = 5
    # Shared cap across everyone, about 80% of Groq's free daily requests divided by the
    # ~3 Groq calls an answer makes. Above it, everyone gets search-only results.
    global_ai_answers_per_day: int = 250

    # App
    public_api_url: str = "http://localhost:8000"  # used in MCP auth metadata
    # Frontend URL(s) and the extension's origin (chrome-extension://<id>), comma-separated.
    allowed_origins: str = Field(
        "http://localhost:5173", validation_alias=AliasChoices("allowed_origins", "cors_origins")
    )
    # Burst protection for the no-login demo (daily answers are counted in the usage table).
    demo_rate_limit: str = "20/minute"
    log_level: str = "INFO"

    @property
    def cors_origin_list(self) -> list[str]:
        # Browsers send the origin without a trailing slash, so "https://x.app/" would never match.
        return [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
