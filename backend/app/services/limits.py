"""Plan limit checks and monthly usage counters."""

from datetime import date

from fastapi import HTTPException, status

from app import db
from app.config import PLAN_LIMITS


def month_start() -> date:
    return date.today().replace(day=1)


class LimitExceeded(HTTPException):
    def __init__(self, kind: str, limit: int, plan: str):
        super().__init__(
            status.HTTP_402_PAYMENT_REQUIRED,
            detail={
                "code": "plan_limit",
                "kind": kind,
                "limit": limit,
                "plan": plan,
                "message": _MESSAGES[kind].format(limit=limit),
            },
        )


_MESSAGES = {
    "playlists": "Your plan allows {limit} collections. Delete one or upgrade to add more.",
    "video_hours": "Your plan allows {limit} hours of indexed video in total.",
    "questions": "You've used all {limit} questions for this month.",
    "summaries": "You've used all {limit} summaries for this month.",
}


async def get_plan(user_id: str) -> str:
    row = await db.fetch_one("select plan from profiles where id = %s", (user_id,))
    if row is None:
        # Trigger normally creates it; be defensive for users created before the migration.
        await db.execute("insert into profiles (id) values (%s) on conflict do nothing", (user_id,))
        return "free"
    return row["plan"]


async def get_usage(user_id: str) -> dict:
    plan = await get_plan(user_id)
    month = month_start()
    row = await db.fetch_one(
        "select questions, summaries from usage where user_id = %s and month = %s", (user_id, month)
    )
    totals = await db.fetch_one(
        """select count(*)::int as playlists, coalesce(sum(total_seconds), 0)::int as video_seconds
           from collections where user_id = %s""",
        (user_id,),
    )
    return {
        "plan": plan,
        "month": month.isoformat(),
        "limits": PLAN_LIMITS[plan],
        "used": {
            "playlists": totals["playlists"],
            "video_hours": round(totals["video_seconds"] / 3600, 2),
            "questions": row["questions"] if row else 0,
            "summaries": row["summaries"] if row else 0,
        },
    }


async def check_new_collection(user_id: str, extra_seconds: int) -> None:
    usage = await get_usage(user_id)
    limits, used, plan = usage["limits"], usage["used"], usage["plan"]
    if limits["playlists"] is not None and used["playlists"] >= limits["playlists"]:
        raise LimitExceeded("playlists", limits["playlists"], plan)
    if limits["video_hours"] is not None and used["video_hours"] + extra_seconds / 3600 > limits["video_hours"]:
        raise LimitExceeded("video_hours", limits["video_hours"], plan)


async def check_and_count(user_id: str, kind: str) -> None:
    """Atomically check the monthly counter for questions/summaries and increment it."""
    assert kind in ("questions", "summaries")
    plan = await get_plan(user_id)
    limit = PLAN_LIMITS[plan][kind]
    month = month_start()
    await db.execute(
        "insert into usage (user_id, month) values (%s, %s) on conflict do nothing", (user_id, month)
    )
    if limit is None:
        await db.execute(
            f"update usage set {kind} = {kind} + 1 where user_id = %s and month = %s", (user_id, month)
        )
        return
    row = await db.fetch_one(
        f"""update usage set {kind} = {kind} + 1
            where user_id = %s and month = %s and {kind} < %s
            returning {kind}""",
        (user_id, month, limit),
    )
    if row is None:
        raise LimitExceeded(kind, limit, plan)


async def refund(user_id: str, kind: str) -> None:
    """Undo a count when the request failed before producing anything."""
    await db.execute(
        f"update usage set {kind} = greatest({kind} - 1, 0) where user_id = %s and month = %s",
        (user_id, month_start()),
    )
