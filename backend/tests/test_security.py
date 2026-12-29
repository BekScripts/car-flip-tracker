import re

import pytest
from fastapi.routing import APIRoute, iter_route_contexts
from fastapi.testclient import TestClient

from app.api.security import PUBLIC_ROUTES
from app.config import get_settings
from app.main import app, create_app
from tests.conftest import ORIGIN


def test_every_route_requires_login_unless_public(client: TestClient) -> None:
    seen = set()
    for route in iter_route_contexts(app.routes):
        # Anything else (a mount, a plain Starlette route) skips the login check.
        assert isinstance(route.original_route, APIRoute), f"{route} skips the login check"
        assert route.path and route.methods
        for method in route.methods:
            seen.add((method, route.path))
            if (method, route.path) in PUBLIC_ROUTES:
                continue
            response = client.request(method, re.sub(r"{[^}]*}", "1", route.path))
            assert response.status_code == 401, f"{method} {route.path} is open"

    assert seen >= {*PUBLIC_ROUTES, ("GET", "/api/auth/me"), ("POST", "/api/auth/logout")}


def test_only_health_and_login_are_public() -> None:
    assert {("GET", "/api/health"), ("POST", "/api/auth/login")} == PUBLIC_ROUTES


def test_new_routes_are_private_by_default() -> None:
    new_app = create_app(get_settings())

    @new_app.get("/api/new")
    def new_route() -> str:
        return "secret"

    assert TestClient(new_app, base_url=ORIGIN).get("/api/new").status_code == 401


@pytest.mark.parametrize("path", ["/api/docs", "/api/openapi.json", "/docs", "/redoc"])
def test_api_docs_are_off_in_production(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 404


def test_api_docs_are_on_in_development() -> None:
    dev_app = create_app(get_settings().model_copy(update={"app_env": "development"}))
    dev_client = TestClient(dev_app, base_url=ORIGIN)

    assert dev_client.get("/api/docs").status_code == 200
    assert dev_client.get("/api/openapi.json").status_code == 200


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
@pytest.mark.parametrize(
    "origin",
    [None, "null", "https://evil.example", "https://localhost:8080", "http://localhost:80801"],
)
def test_writes_from_other_origins_are_rejected(method: str, origin: str | None) -> None:
    client = TestClient(app, base_url=ORIGIN)
    headers = {"Origin": origin} if origin else {}

    response = client.request(method, "/api/auth/login", headers=headers)

    assert response.status_code == 403


def test_writes_from_our_origin_and_reads_without_one_are_allowed() -> None:
    client = TestClient(app, base_url=ORIGIN)

    assert client.post("/api/auth/login", headers={"Origin": ORIGIN}).status_code == 422
    assert client.get("/api/health").status_code == 200
