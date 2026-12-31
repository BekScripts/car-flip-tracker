"""The command in the Dockerfile that starts the API: migrate, clean up, then run."""

import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

from tests.conftest import BACKEND_DIR


def start_commands() -> list[str]:
    """Of the development image and of the production one."""
    lines = re.findall(r"^CMD (\[.*\])$", (BACKEND_DIR / "Dockerfile").read_text(), re.MULTILINE)
    commands = [json.loads(line) for line in lines]
    assert [command[:2] for command in commands] == [["sh", "-c"], ["sh", "-c"]]
    return [command[2] for command in commands]


def run(tmp_path: Path, command: str, alembic: str = "", python: str = "") -> tuple[int, list[str]]:
    """Run it with made-up programs that note that they ran. Returns its exit code and the notes."""
    programs, notes = tmp_path / "bin", tmp_path / "notes"
    programs.mkdir()
    for name, then in [("alembic", alembic), ("python", python), ("uvicorn", "")]:
        program = programs / name
        program.write_text(f'#!/bin/sh\necho "{name} $*" >>"{notes}"\n{then}\n')
        program.chmod(0o755)
    if not shutil.which("timeout"):
        # A Mac has none. Good enough where nothing takes long.
        (programs / "timeout").write_text('#!/bin/sh\nshift\nexec "$@"\n')
        (programs / "timeout").chmod(0o755)
    done = subprocess.run(
        ["sh", "-c", command],
        env={"PATH": f"{programs}:{os.environ['PATH']}"},
        capture_output=True,
        timeout=30,
    )
    return done.returncode, [line.split()[0] for line in notes.read_text().splitlines()]


@pytest.mark.parametrize("command", start_commands(), ids=["dev", "prod"])
def test_the_start(tmp_path: Path, command: str) -> None:
    assert "python -m app.cli clean-files ||" in command and "--remove" not in command

    assert run(tmp_path, command) == (0, ["alembic", "python", "uvicorn"])


@pytest.mark.parametrize("command", start_commands(), ids=["dev", "prod"])
def test_a_failed_migration_stops_the_start(tmp_path: Path, command: str) -> None:
    code, ran = run(tmp_path, command, alembic="exit 1")

    assert code != 0
    assert ran == ["alembic"]


@pytest.mark.parametrize("command", start_commands(), ids=["dev", "prod"])
def test_a_failed_cleanup_does_not(tmp_path: Path, command: str) -> None:
    assert run(tmp_path, command, python="exit 1") == (0, ["alembic", "python", "uvicorn"])


@pytest.mark.skipif(not shutil.which("timeout"), reason="needs the timeout of Linux")
@pytest.mark.parametrize("command", start_commands(), ids=["dev", "prod"])
def test_a_slow_cleanup_is_stopped(tmp_path: Path, command: str) -> None:
    assert command.count("timeout 10 ") == 1
    started = time.monotonic()

    ran = run(tmp_path, command.replace("timeout 10 ", "timeout 1 "), python="exec sleep 20")

    assert ran == (0, ["alembic", "python", "uvicorn"])
    assert time.monotonic() - started < 10
