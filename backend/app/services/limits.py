"""Daily free limits. Counters live in the usage table, keyed by user id, "ip:<addr>"
for guests, or "global" for the shared AI cap. Days run midnight to midnight IST."""

from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException, status

from app import db
from app.config import get_settings

IST = timezone(timedelta(hours=5, minutes=30))
GLOBAL = "global"


def today() -> date:
    return datetime.now(IST).date()


def resets_at() -> datetime:
    """Next midnight IST, when the daily counters start over."""
    return datetime.combine(today() + timedelta(days=1), datetime.min.time(), IST)


def guest_key(ip: str) -> str:
    return f"ip:{ip}"


class LimitExceeded(HTTPException):
    def __init__(self, code: str, message: str, http_status: int = status.HTTP_429_TOO_MANY_REQUESTS):
        super().__init__(http_status, detail={"code": code, "message": message})


async def _row(key: str) -> dict:
    row = await db.fetch_one(
        "select videos_added, ai_answers from usage where user_or_ip = %s and day = %s", (key, today())
    )
    return row or {"videos_added": 0, "ai_answers": 0}


async def get_usage(user_id: str) -> dict:
    settings = get_settings()
    row = await _row(user_id)
    return {
        "day": today().isoformat(),
        "resets_at": resets_at().isoformat(),
        "limits": {
            "videos_added": settings.videos_per_day,
            "ai_answers": settings.user_ai_answers_per_day,
            "max_video_seconds": settings.max_video_seconds,
            "playlist_max_videos": settings.playlist_max_videos,
            "video_ttl_days": settings.video_ttl_days,
        },
        "used": {"videos_added": row["videos_added"], "ai_answers": row["ai_answers"]},
        "ai_paused": not await global_ai_available(),
    }


async def _take(key: str, column: str, limit: int) -> bool:
    """Atomically add 1 to today's counter if it is below the limit."""
    assert column in ("videos_added", "ai_answers")
    row = await db.fetch_one(
        f"""insert into usage (user_or_ip, day, {column}) values (%s, %s, 1)
            on conflict (user_or_ip, day) do update set {column} = usage.{column} + 1
            where usage.{column} < %s
            returning {column}""",
        (key, today(), limit),
    )
    return row is not None


async def _give_back(key: str, column: str) -> None:
    await db.execute(
        f"update usage set {column} = greatest({column} - 1, 0) where user_or_ip = %s and day = %s",
        (key, today()),
    )


# ---- videos ----

async def take_video(user_id: str) -> None:
    limit = get_settings().videos_per_day
    if not await _take(user_id, "videos_added", limit):
        raise LimitExceeded("daily_video_limit", f"You've added {limit} videos today. Try again tomorrow.")


async def refund_video(user_id: str) -> None:
    await _give_back(user_id, "videos_added")


# ---- AI answers ----

async def global_ai_available() -> bool:
    return (await _row(GLOBAL))["ai_answers"] < get_settings().global_ai_answers_per_day


async def take_ai_answer(key: str, guest: bool = False) -> str | None:
    """Reserve one AI answer for this user/guest. Returns None if allowed, otherwise the
    reason AI answers are paused (the caller falls back to search-only results)."""
    settings = get_settings()
    limit = settings.guest_ai_answers_per_day if guest else settings.user_ai_answers_per_day
    if not await _take(key, "ai_answers", limit):
        if guest:
            return f"You've used the {limit} free AI answers for today. Sign in for {settings.user_ai_answers_per_day} a day."
        return f"You've used your {limit} AI answers for today."
    if not await _take(GLOBAL, "ai_answers", settings.global_ai_answers_per_day):
        await _give_back(key, "ai_answers")
        return "AI answers are paused for everyone today because the free AI quota is nearly used up."
    return None


async def refund_ai_answer(key: str) -> None:
    """Undo a reservation when the answer failed before producing anything."""
    await _give_back(key, "ai_answers")
    await _give_back(GLOBAL, "ai_answers")
