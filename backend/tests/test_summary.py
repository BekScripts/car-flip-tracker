import datetime as dt
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app import dates
from app.config import get_settings
from app.models import Stage, User
from tests.conftest import PASSWORD
from tests.factories import make_car, make_expense, make_user

TODAY = dt.date(2026, 6, 1)


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def summary(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/summary")
    assert response.status_code == 200, response.json()
    return response.json()


def figures(body: dict[str, Any]) -> dict[str, Any]:
    keys = (
        "year",
        "money_tied_up_cents",
        "profit_cents",
        "cars_sold",
        "average_profit_cents",
        "average_days_held",
    )
    return {key: body[key] for key in keys}


def test_no_cars(client: TestClient, owner: User) -> None:
    body = summary(client)

    assert figures(body) == {
        "year": 2026,
        "money_tied_up_cents": 0,
        "profit_cents": 0,
        "cars_sold": 0,
        "average_profit_cents": None,
        "average_days_held": None,
    }
    assert (body["in_progress"], body["recently_sold"], body["has_cars"]) == ([], [], False)


def test_only_unsold_cars(client: TestClient, owner: User, db: Session) -> None:
    # Money tied up: 8,500.00 + 234.50 parts in the car in repair, and 7,000.00 in the listed car.
    # Cars in bidding and lost have none.
    repair = make_car(db, owner, Stage.REPAIR)
    make_expense(db, repair, amount_cents=23_450)
    listed = make_car(db, owner, Stage.LISTED, purchase_price_cents=700_000)
    bidding = make_car(db, owner, Stage.BIDDING)
    make_car(db, owner, Stage.LOST)

    body = summary(client)

    assert figures(body) == {
        "year": 2026,
        "money_tied_up_cents": 873_450 + 700_000,
        "profit_cents": 0,
        "cars_sold": 0,
        "average_profit_cents": None,
        "average_days_held": None,
    }
    # In the order of the stages, without the lost car.
    assert [car["id"] for car in body["in_progress"]] == [bidding.id, repair.id, listed.id]
    assert (body["recently_sold"], body["has_cars"]) == ([], True)


def test_a_year_with_a_loss(client: TestClient, owner: User, db: Session) -> None:
    # Both bought for $8,500.00 on March 3, 2026.
    #   Sold for $12,500.00 on May 15 after 73 days: profit $4,000.00
    #   Sold for $7,000.00 on April 2 after 30 days, with $500.00 shipping: loss -$2,000.00
    #   Sold last year: left out of this year's figures, but still recently sold.
    #   Profit:  4,000.00 - 2,000.00 = $2,000.00, $1,000.00 per car
    #   Days:    (73 + 30) / 2 = 51.5, rounded half up to 52
    gain = make_car(db, owner, Stage.SOLD)
    loss = make_car(db, owner, Stage.SOLD, sale_price_cents=700_000, sale_date=dt.date(2026, 4, 2))
    make_expense(db, loss, category="shipping", amount_cents=50_000)
    last_year = make_car(
        db,
        owner,
        Stage.SOLD,
        purchase_date=dt.date(2025, 10, 1),
        sale_date=dt.date(2025, 12, 1),
    )

    body = summary(client)

    assert figures(body) == {
        "year": 2026,
        "money_tied_up_cents": 0,
        "profit_cents": 200_000,
        "cars_sold": 2,
        "average_profit_cents": 100_000,
        "average_days_held": 52,
    }
    assert [(sold["car"]["id"], sold["profit_cents"]) for sold in body["recently_sold"]] == [
        (gain.id, 400_000),
        (loss.id, -200_000),
        (last_year.id, 400_000),
    ]
    assert body["in_progress"] == []


def test_only_the_last_five_sales(client: TestClient, owner: User, db: Session) -> None:
    cars = [make_car(db, owner, Stage.SOLD, sale_date=dt.date(2026, 5, day)) for day in range(1, 8)]

    sold = summary(client)["recently_sold"]

    assert [entry["car"]["id"] for entry in sold] == [car.id for car in reversed(cars)][:5]


@pytest.mark.parametrize(
    ("moment", "year", "counted"),
    [
        # 10 pm on December 31 in New York, already January 1 in UTC.
        (dt.datetime(2026, 1, 1, 3, 0, tzinfo=dt.UTC), 2025, "december"),
        # 1 am on January 1 in New York.
        (dt.datetime(2026, 1, 1, 6, 0, tzinfo=dt.UTC), 2026, "january"),
    ],
)
def test_the_year_turns_in_the_app_timezone(
    client: TestClient,
    owner: User,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    moment: dt.datetime,
    year: int,
    counted: str,
) -> None:
    settings = get_settings().model_copy(update={"app_timezone": "America/New_York"})
    monkeypatch.setattr(dates, "get_settings", lambda: settings)
    monkeypatch.setattr(dates, "today", lambda: dates.local_date(moment))
    bought = {"purchase_date": dt.date(2025, 12, 1), "purchase_price_cents": 800_000}
    december = make_car(db, owner, Stage.SOLD, **bought, sale_date=dt.date(2025, 12, 31))
    january = make_car(
        db, owner, Stage.SOLD, **bought, sale_date=dt.date(2026, 1, 1), sale_price_cents=900_000
    )

    body = summary(client)

    profit = {"december": 450_000, "january": 100_000}[counted]
    assert (body["year"], body["cars_sold"], body["profit_cents"]) == (year, 1, profit)
    assert [sold["car"]["id"] for sold in body["recently_sold"]] == [january.id, december.id]


def test_only_the_users_own_cars(client: TestClient, owner: User, db: Session) -> None:
    someone_else = make_user(db)
    make_car(db, someone_else, Stage.SOLD)
    make_car(db, someone_else, Stage.REPAIR)

    body = summary(client)

    assert (body["cars_sold"], body["money_tied_up_cents"], body["has_cars"]) == (0, 0, False)
    assert (body["in_progress"], body["recently_sold"]) == ([], [])


def test_needs_a_login(client: TestClient) -> None:
    assert client.get("/api/summary").status_code == 401
