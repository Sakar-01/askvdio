"""Run only the indexing worker (e.g. on your laptop when YouTube blocks the
cloud server's IP). Set RUN_WORKER=false on the server so they don't compete.

    python -m scripts.run_worker
"""

import asyncio
import logging

from app import db
from app.worker import worker_loop


async def main() -> None:
    logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    await db.open_pool()
    try:
        await worker_loop(asyncio.Event())
    finally:
        await db.close_pool()


if __name__ == "__main__":
    asyncio.run(main())
