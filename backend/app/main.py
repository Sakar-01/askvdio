import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import db
from app.config import get_settings
from app.mcp_server import mcp, mcp_http_app
from app.routers import collections, misc, videos

settings = get_settings()
logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


_mcp_app = mcp_http_app()  # must exist before lifespan runs its session manager


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await db.open_pool()
    try:
        async with mcp.session_manager.run():
            yield
    finally:
        await db.close_pool()


app = FastAPI(title="AskVdio API", version="0.1.0", lifespan=lifespan)


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(misc.router)
app.include_router(collections.router)
app.include_router(videos.router)

# MCP endpoint at /mcp (plus OAuth protected-resource metadata). Mounted last so API routes win.
app.mount("/", _mcp_app)
