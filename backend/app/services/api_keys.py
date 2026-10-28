"""Personal API keys (used by MCP clients). Format: sk_askv_<random>."""

import hashlib
import secrets

from app import db

PREFIX = "sk_askv_"
MAX_KEYS = 5


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


async def create_key(user_id: str, name: str) -> dict:
    count = await db.fetch_one(
        "select count(*)::int as n from api_keys where user_id = %s and revoked_at is null", (user_id,)
    )
    if count["n"] >= MAX_KEYS:
        raise ValueError(f"You can have at most {MAX_KEYS} active keys. Revoke one first.")
    key = PREFIX + secrets.token_urlsafe(32)
    row = await db.fetch_one(
        """insert into api_keys (user_id, name, prefix, key_hash) values (%s, %s, %s, %s)
           returning id, name, prefix, created_at""",
        (user_id, name, key[: len(PREFIX) + 4], hash_key(key)),
    )
    return {**row, "key": key}


async def list_keys(user_id: str) -> list[dict]:
    return await db.fetch_all(
        """select id, name, prefix, created_at, last_used_at from api_keys
           where user_id = %s and revoked_at is null order by created_at desc""",
        (user_id,),
    )


async def revoke_key(user_id: str, key_id: str) -> bool:
    row = await db.fetch_one(
        "update api_keys set revoked_at = now() where id = %s and user_id = %s and revoked_at is null returning id",
        (key_id, user_id),
    )
    return row is not None


async def user_for_key(key: str) -> str | None:
    if not key.startswith(PREFIX):
        return None
    row = await db.fetch_one(
        """update api_keys set last_used_at = now()
           where key_hash = %s and revoked_at is null returning user_id""",
        (hash_key(key),),
    )
    return str(row["user_id"]) if row else None
