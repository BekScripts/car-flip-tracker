"""An id that is too large for the database answers like any other id that is not there."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.main import app
from app.models import User
from tests.factories import make_car

# An id that could be there, the first one a Postgres integer cannot hold, and one of 25 digits.
NUMBERS = [999_999, 2**31, 10**24, -(10**24)]

# What an address needs besides its ids, so that nothing else is refused before the id.
PATH_VALUES = {"item": "title_received", "key": "00000000-0000-4000-8000-000000000141"}
QUERIES = {
    "/api/cars/{car_id}/bid-estimates/at": {"bid_cents": 100_000},
    "/api/cars/{car_id}/sale-at": {"price_cents": 100_000},
    "/api/cars/{car_id}/notes/{note_id}": {"updated_at": "2026-05-01T12:00:00Z"},
}
BODIES: dict[tuple[str, str], dict[str, Any]] = {
    ("put", "/api/cars/{car_id}/bid-estimates"): {
        "auction_fee_basis_points": 0,
        "auction_fee_fixed_cents": 0,
        "expected_sale_price_cents": 100_000,
        "target_profit_cents": 0,
    },
    ("post", "/api/cars/{car_id}/stage"): {"stage": "lost"},
    ("post", "/api/cars/{car_id}/expenses"): {"category": "parts", "amount_cents": 100},
    ("post", "/api/loans/{loan_id}/payments"): {"amount_cents": 100},
    ("post", "/api/cars/{car_id}/offers"): {"amount_cents": 100},
    ("put", "/api/offers/{offer_id}"): {"amount_cents": 100},
    ("post", "/api/overhead/{overhead_id}/amounts"): {
        "starts_on": "2026-05-01",
        "amount_cents": 100,
    },
    ("post", "/api/cars/{car_id}/paperwork"): {"name": "Spare key"},
    ("put", "/api/paperwork/{item_id}"): {"name": "Spare key"},
    ("post", "/api/cars/{car_id}/sale"): {"sale_price_cents": 100_000},
    ("post", "/api/cars/{car_id}/notes"): {"key": PATH_VALUES["key"], "body": "Spare key"},
    ("put", "/api/cars/{car_id}/notes/{note_id}"): {
        "body": "Spare key",
        "updated_at": "2026-05-01T12:00:00Z",
    },
}


def addresses_with_an_id() -> list[tuple[str, str, list[str]]]:
    """The method, path and names of the ids of each, from the app, so a new one is tested too."""
    found = []
    for path, operations in app.openapi()["paths"].items():
        for method, operation in operations.items():
            ids = [
                parameter["name"]
                for parameter in operation.get("parameters", [])
                if parameter["in"] == "path" and parameter["schema"].get("type") == "integer"
            ]
            if ids:
                found.append((method, path, ids))
    return found


ADDRESSES = addresses_with_an_id()


def test_the_addresses_are_found() -> None:
    # There were 40 when this was written. Without any, the test below would pass on nothing.
    assert len(ADDRESSES) >= 40


@pytest.mark.parametrize("number", NUMBERS)
@pytest.mark.parametrize(
    ("method", "path", "ids"), ADDRESSES, ids=[f"{m.upper()} {p}" for m, p, _ in ADDRESSES]
)
def test_an_id_that_is_not_there(
    client: TestClient, owner: User, method: str, path: str, ids: list[str], number: int
) -> None:
    body = BODIES.get((method, path), {}) if method in ("post", "put", "patch") else None

    response = client.request(
        method,
        path.format(**PATH_VALUES | dict.fromkeys(ids, number)),
        params=QUERIES.get(path),
        json=body,
    )

    # A 422 means that a new address needs an example in QUERIES or BODIES above.
    assert (response.status_code, response.json()) == (404, {"detail": "Not found"})


@pytest.mark.parametrize("number", NUMBERS)
def test_an_amount_change_that_is_not_there(client: TestClient, owner: User, number: int) -> None:
    """An address with two ids. The second is only read when the first one is there."""
    created = client.post(
        "/api/overhead",
        json={
            "category": "software",
            "description": "Bookkeeping app",
            "amount_cents": 2_000,
            "date": "2026-03-01",
            "repeat": "monthly",
        },
    )
    assert created.status_code == 201, created.json()

    response = client.delete(f"/api/overhead/{created.json()['id']}/amounts/{number}")

    assert (response.status_code, response.json()) == (404, {"detail": "Not found"})


@pytest.mark.parametrize("number", NUMBERS)
def test_a_note_that_is_not_there(
    client: TestClient, owner: User, db: Session, number: int
) -> None:
    """Another address with two ids."""
    url = f"/api/cars/{make_car(db, owner).id}/notes/{number}"
    time = "2026-05-01T12:00:00Z"

    for response in [
        client.put(url, json={"body": "Spare key", "updated_at": time}),
        client.delete(url, params={"updated_at": time}),
    ]:
        assert (response.status_code, response.json()) == (404, {"detail": "Not found"})
