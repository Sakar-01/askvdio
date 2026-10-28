import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded

from app import db
from app.config import get_settings
from app.limiter import limiter
from app.mcp_server import mcp, mcp_http_app
from app.routers import collections, demo, misc
from app.worker import worker_loop

settings = get_settings()
logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


_mcp_app = mcp_http_app()  # must exist before lifespan runs its session manager


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await db.open_pool()
    stop = asyncio.Event()
    task = asyncio.create_task(worker_loop(stop)) if settings.run_worker else None
    try:
        async with mcp.session_manager.run():
            yield
    finally:
        stop.set()
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        await db.close_pool()


app = FastAPI(title="AskVdio API", version="0.1.0", lifespan=lifespan)
app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limited(_request: Request, _exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={"detail": {"code": "rate_limited", "message": "You've used the free demo questions. Sign up free to keep asking."}},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(misc.router)
app.include_router(collections.router)
app.include_router(demo.router)

# MCP endpoint at /mcp (plus OAuth protected-resource metadata). Mounted last so API routes win.
app.mount("/", _mcp_app)
