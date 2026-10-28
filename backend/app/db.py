"""Async Postgres pool (Supabase). The backend connects as the postgres role,
so every query that touches user data must filter by user_id explicitly."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from pgvector.psycopg import register_vector_async
from psycopg import AsyncConnection
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from app.config import get_settings

_pool: AsyncConnectionPool | None = None


async def _configure(conn: AsyncConnection) -> None:
    await register_vector_async(conn)


async def open_pool() -> None:
    global _pool
    if _pool is not None:
        return
    settings = get_settings()
    _pool = AsyncConnectionPool(
        settings.database_url,
        min_size=1,
        max_size=5,
        open=False,
        configure=_configure,
        # prepare_threshold=None keeps us compatible with Supabase's pgbouncer pooler
        kwargs={"row_factory": dict_row, "prepare_threshold": None, "autocommit": True},
    )
    await _pool.open()


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


@asynccontextmanager
async def connection() -> AsyncIterator[AsyncConnection]:
    if _pool is None:
        await open_pool()
    assert _pool is not None
    async with _pool.connection() as conn:
        yield conn


async def fetch_all(sql: str, params: Any = None) -> list[dict]:
    async with connection() as conn:
        cur = await conn.execute(sql, params)
        return await cur.fetchall()


async def fetch_one(sql: str, params: Any = None) -> dict | None:
    async with connection() as conn:
        cur = await conn.execute(sql, params)
        return await cur.fetchone()


async def execute(sql: str, params: Any = None) -> None:
    async with connection() as conn:
        await conn.execute(sql, params)
