import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.config import get_settings, load_settings

BACKEND_DIR = Path(__file__).resolve().parents[1]
ORIGIN = "http://localhost:8080"
EMAIL = "owner@example.com"
PASSWORD = "correct horse battery"


def require_test_database(name: str) -> None:
    if not name.endswith("_test"):
        pytest.exit(
            f"Refusing to run: the test database is named {name!r}, but must end in _test. "
            "Tests delete everything in it.",
            returncode=4,
        )


# Point the app at the test database before anything connects or app.main is imported.
os.environ["APP_ORIGIN"] = ORIGIN
os.environ["APP_ENV"] = "production"
test_database = os.environ.get("TEST_POSTGRES_DB") or f"{load_settings().postgres_db}_test"
require_test_database(test_database)
os.environ["POSTGRES_DB"] = test_database
get_settings.cache_clear()

from app import auth, backup_status, files  # noqa: E402
from app.db import Base, get_engine, get_sessionmaker  # noqa: E402
from app.main import app, create_app  # noqa: E402
from app.models import User  # noqa: E402


@pytest.fixture(scope="session")
def alembic_config() -> Config:
    return Config(BACKEND_DIR / "alembic.ini")


@pytest.fixture(scope="session", autouse=True)
def _database(alembic_config: Config) -> Iterator[None]:
    """Create an empty test database and build its tables with the real migrations."""
    url = get_settings().database_url
    assert url.database is not None
    require_test_database(url.database)
    admin = create_engine(url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as connection:
        name = connection.dialect.identifier_preparer.quote(url.database)
        connection.execute(text(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)"))
        connection.execute(text(f"CREATE DATABASE {name}"))
    admin.dispose()
    command.upgrade(alembic_config, "head")
    yield
    get_engine().dispose()


@pytest.fixture(autouse=True)
def _empty_tables(_database: None) -> Iterator[None]:
    yield
    with get_engine().begin() as connection:
        require_test_database(connection.execute(text("SELECT current_database()")).scalar_one())
        for table in reversed(Base.metadata.sorted_tables):
            connection.execute(table.delete())


@pytest.fixture(autouse=True)
def files_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """An empty folder in the place of the volume with photos and PDFs, for every test."""
    folder = tmp_path / "files"
    folder.mkdir()
    monkeypatch.setattr(files, "FILES_DIR", folder)
    return folder


@pytest.fixture(autouse=True)
def status_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """No backup was ever made. open_gate() in tests/pictures.py changes that."""
    folder = tmp_path / "backup-status"
    folder.mkdir()
    monkeypatch.setattr(backup_status, "STATUS_DIR", folder)
    return folder


@pytest.fixture
def db() -> Iterator[Session]:
    with get_sessionmaker()() as session:
        yield session


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def https_client() -> Iterator[TestClient]:
    origin = "https://cars.example.com"
    https_app = create_app(get_settings().model_copy(update={"app_origin": origin}))
    with TestClient(https_app, base_url=origin, headers={"Origin": origin}) as test_client:
        yield test_client


@pytest.fixture
def user(db: Session) -> str:
    auth.create_user(db, EMAIL, PASSWORD)
    return EMAIL


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    # Here, because tests.factories imports this module.
    from tests.factories import make_user

    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


def field_errors(response: Any) -> dict[str, str]:
    """The message of each invalid field of a 422 response, by its name like "shares.0.car_id"."""
    assert response.status_code == 422
    # Without Pydantic's prefix, as the screens show them.
    return {
        ".".join(map(str, error["loc"][1:])): error["msg"].removeprefix("Value error, ")
        for error in response.json()["detail"]
    }
