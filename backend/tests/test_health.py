from collections.abc import Iterator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.main import app


def test_health_ok_when_database_reachable(client: TestClient) -> None:
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_health_503_when_database_unreachable(client: TestClient) -> None:
    # Port 1 on localhost refuses connections, simulating a database that is down.
    url = get_settings().database_url.set(host="127.0.0.1", port=1)
    dead_engine = create_engine(url, connect_args={"connect_timeout": 1})

    def dead_db() -> Iterator[Session]:
        with Session(dead_engine) as session:
            yield session

    app.dependency_overrides[get_db] = dead_db

    response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"status": "error", "database": "unavailable"}
    dead_engine.dispose()
