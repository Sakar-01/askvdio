"""Local CPU embeddings with fastembed (ONNX, no PyTorch) - bge-small, 384 dims."""

import asyncio
import threading
from collections.abc import Callable
from functools import lru_cache

import numpy as np
from fastembed import TextEmbedding

from app.config import get_settings

_lock = threading.Lock()


@lru_cache
def _model() -> TextEmbedding:
    return TextEmbedding(get_settings().embedding_model)


# Small batches: ONNX keeps its peak buffers, and batch 32 on a 2-hour video peaked at ~730 MB
# (Render free has 512 MB). Batch 4 peaks at ~335 MB with about the same speed.
def embed_passages(
    texts: list[str], batch_size: int = 4, on_progress: Callable[[int, int], None] | None = None
) -> np.ndarray:
    """on_progress(done, total) is called after each batch (from this worker thread)."""
    if not texts:
        return np.zeros((0, get_settings().embedding_dim), dtype=np.float32)
    with _lock:  # keep peak RAM predictable on a 512 MB instance
        out = []
        for vec in _model().passage_embed(texts, batch_size=batch_size):
            out.append(vec)
            if on_progress and (len(out) % batch_size == 0 or len(out) == len(texts)):
                on_progress(len(out), len(texts))
        return np.array(out, dtype=np.float32)


def embed_query(text: str) -> np.ndarray:
    with _lock:
        return np.array(next(iter(_model().query_embed(text))), dtype=np.float32)


async def aembed_passages(texts: list[str], on_progress: Callable[[int, int], None] | None = None) -> np.ndarray:
    return await asyncio.to_thread(embed_passages, texts, on_progress=on_progress)


async def aembed_query(text: str) -> np.ndarray:
    return await asyncio.to_thread(embed_query, text)
