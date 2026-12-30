import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.config import load_settings

BACKEND_DIR = Path(__file__).resolve().parents[1]
REQUIRED = ("APP_ORIGIN", "POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB")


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


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:8080",
        "https://cars.example.com",
        "http://192.168.1.5",
        "http://[::1]:8080",
    ],
)
def test_valid_app_origin(monkeypatch: pytest.MonkeyPatch, origin: str) -> None:
    monkeypatch.setenv("APP_ORIGIN", origin)

    assert load_settings().app_origin == origin


@pytest.mark.parametrize(
    "origin",
    [
        "",
        "localhost:8080",
        "ftp://localhost",
        "http://localhost:8080/",
        "http://localhost:8080/app",
        "https://cars.example.com:443",
        "https://Cars.example.com",
        "http://localhost:port",
    ],
)
def test_invalid_app_origin_is_rejected(monkeypatch: pytest.MonkeyPatch, origin: str) -> None:
    monkeypatch.setenv("APP_ORIGIN", origin)

    with pytest.raises(SystemExit) as exc_info:
        load_settings()

    assert "APP_ORIGIN" in str(exc_info.value.code)


def test_app_timezone_defaults_to_new_york(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("APP_TIMEZONE", raising=False)

    assert load_settings().app_timezone == "America/New_York"


@pytest.mark.parametrize("timezone", ["America/Chicago", "Europe/London", "UTC"])
def test_valid_app_timezone(monkeypatch: pytest.MonkeyPatch, timezone: str) -> None:
    monkeypatch.setenv("APP_TIMEZONE", timezone)

    assert load_settings().timezone.key == timezone


@pytest.mark.parametrize(
    "timezone", ["", "America", "america/new_york", "Mars/Olympus_Mons", "../etc/passwd", "EST+5"]
)
def test_invalid_app_timezone_is_rejected(monkeypatch: pytest.MonkeyPatch, timezone: str) -> None:
    monkeypatch.setenv("APP_TIMEZONE", timezone)

    with pytest.raises(SystemExit) as exc_info:
        load_settings()

    assert "APP_TIMEZONE: Value error, must be a time zone name" in str(exc_info.value.code)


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
