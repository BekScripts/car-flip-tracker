"""Converts one photo at a time, in a process of its own: app/photo_worker.py."""

import asyncio
import contextlib
import json
import logging
import subprocess
import sys
import threading
import time
from collections.abc import AsyncIterator
from pathlib import Path

logger = logging.getLogger(__name__)

# How long an upload waits for the ones before it, and how long one photo may take. Together they
# stay below the 60 seconds of nginx.conf.
WAIT_SECONDS = 20
CONVERT_SECONDS = 30
POLL_SECONDS = 0.1

# What must be free before a photo is started, so that it never pushes out the database.
MIN_AVAILABLE_MEMORY = 1024 * 1024 * 1024
MEMINFO = Path("/proc/meminfo")

BACKEND_DIR = Path(__file__).resolve().parents[1]
WORKER = (sys.executable, "-m", "app.photo_worker")

# Holds for the whole app, because uvicorn runs as one process. See the Dockerfile.
_slot = threading.Lock()


class Busy(Exception):
    """No photo can be converted now. Trying again later can help."""


class Refused(Exception):
    """The photo cannot be used. The message is for the user."""


def available_memory() -> int | None:
    """In bytes, or None where the system does not say, such as on a Mac."""
    try:
        for line in MEMINFO.read_text().splitlines():
            name, _, value = line.partition(":")
            if name == "MemAvailable":
                return int(value.split()[0]) * 1024
    except OSError, ValueError, IndexError:
        pass
    return None


@contextlib.asynccontextmanager
async def conversion_slot() -> AsyncIterator[None]:
    """Wait for the turn to convert, without holding a thread or a database connection."""
    deadline = time.monotonic() + WAIT_SECONDS
    while not _slot.acquire(blocking=False):
        if time.monotonic() >= deadline:
            raise Busy
        await asyncio.sleep(POLL_SECONDS)
    try:
        available = available_memory()
        if available is not None and available < MIN_AVAILABLE_MEMORY:
            logger.warning("A photo was refused, because the server has too little free memory")
            raise Busy
        yield
    finally:
        _slot.release()


def convert(source: Path, photo: Path, small: Path) -> tuple[int, int]:
    """Write the photo and its small version, and return the size of the photo in pixels.

    Whatever happens to the other process, this only ever refuses the photo.
    """
    try:
        done = subprocess.run(
            [*WORKER, str(source), str(photo), str(small)],
            cwd=BACKEND_DIR,
            # Nothing of the app's own environment, which holds the database password.
            env={"PYTHONDONTWRITEBYTECODE": "1"},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=CONVERT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        logger.warning("A photo was refused, because converting it took too long")
        raise Refused("This photo takes too long to convert. Send a smaller one.") from None
    if done.returncode != 0:
        logger.warning("A photo was refused, because converting it ended with %s", done.returncode)
        raise Refused("This photo could not be converted. Send a smaller one, or another format.")
    answer = json.loads(done.stdout)
    if "refused" in answer:
        raise Refused(answer["refused"])
    return answer["width"], answer["height"]
