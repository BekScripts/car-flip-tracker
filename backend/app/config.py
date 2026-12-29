from functools import lru_cache

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL


class Settings(BaseSettings):
    """Runtime configuration, read from environment variables only."""

    model_config = SettingsConfigDict(case_sensitive=False, extra="ignore")

    postgres_user: str = Field(min_length=1)
    postgres_password: str = Field(min_length=1)
    postgres_db: str = Field(min_length=1)
    postgres_host: str = Field(default="localhost", min_length=1)
    postgres_port: int = 5432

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
