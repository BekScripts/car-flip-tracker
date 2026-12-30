from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, ValidationError, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL

DEFAULT_PORTS = {"http": 80, "https": 443}


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables only."""

    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    # The address typed into the browser. Decides which requests are accepted and whether the
    # session cookie is marked Secure.
    app_origin: str = Field(min_length=1)
    app_env: Literal["production", "development"] = "production"
    # Decides what "today" is. Never use the server's own date.
    app_timezone: str = "America/New_York"
    postgres_user: str = Field(min_length=1)
    postgres_password: str = Field(min_length=1)
    postgres_db: str = Field(min_length=1)
    postgres_host: str = Field(default="localhost", min_length=1)
    postgres_port: int = 5432

    @field_validator("app_origin")
    @classmethod
    def check_app_origin(cls, value: str) -> str:
        """Require the exact form browsers send in the Origin header, to compare it as is."""
        problem = "must be a scheme, host and optional port, like http://localhost:8080"
        try:
            parts = urlsplit(value)
            port = parts.port
        except ValueError:
            raise ValueError(problem) from None
        if parts.scheme not in DEFAULT_PORTS or not parts.hostname:
            raise ValueError(problem)
        host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
        origin = f"{parts.scheme}://{host}"
        if port is not None and port != DEFAULT_PORTS[parts.scheme]:
            origin += f":{port}"
        if value != origin:
            raise ValueError(f"{problem}. Did you mean {origin}?")
        return value

    @field_validator("app_timezone")
    @classmethod
    def check_app_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except ValueError, ZoneInfoNotFoundError:
            raise ValueError("must be a time zone name, like America/New_York") from None
        return value

    @property
    def timezone(self) -> ZoneInfo:
        return ZoneInfo(self.app_timezone)

    @property
    def secure_cookies(self) -> bool:
        return self.app_origin.startswith("https://")

    @property
    def database_url(self) -> URL:
        return URL.create(
            "postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password,
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_db,
        )


def load_settings() -> Settings:
    """Load settings, exiting with a readable message if any are missing or invalid."""
    try:
        return Settings()  # type: ignore[call-arg]
    except ValidationError as exc:
        problems = []
        for error in exc.errors():
            name = str(error["loc"][0]).upper() if error["loc"] else "?"
            if error["type"] == "missing":
                problems.append(f"  {name}: required but not set")
            else:
                problems.append(f"  {name}: {error['msg']}")
        message = (
            "Configuration error: invalid or missing environment variables:\n"
            + "\n".join(problems)
            + "\nCopy .env.example to .env and fill in every value."
        )
        raise SystemExit(message) from None


@lru_cache
def get_settings() -> Settings:
    return load_settings()
