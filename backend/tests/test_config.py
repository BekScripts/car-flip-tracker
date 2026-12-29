import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.config import load_settings

BACKEND_DIR = Path(__file__).resolve().parents[1]
REQUIRED = ("POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB")


def test_missing_variable_is_named_in_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("POSTGRES_PASSWORD", raising=False)

    with pytest.raises(SystemExit) as exc_info:
        load_settings()

    message = str(exc_info.value.code)
    assert "POSTGRES_PASSWORD: required but not set" in message
    assert ".env.example" in message


def test_empty_variable_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("POSTGRES_USER", "")

    with pytest.raises(SystemExit) as exc_info:
        load_settings()

    assert "POSTGRES_USER" in str(exc_info.value.code)


def test_app_refuses_to_start_without_required_variables() -> None:
    env = {k: v for k, v in os.environ.items() if k not in REQUIRED}

    result = subprocess.run(
        [sys.executable, "-c", "import app.main"],
        cwd=BACKEND_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert result.returncode == 1
    for name in REQUIRED:
        assert f"{name}: required but not set" in result.stderr
    assert "Traceback" not in result.stderr
