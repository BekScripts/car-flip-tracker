"""Dates typed for cars, expenses and sales: from 2000 to a year from today. See "Money and dates"
in docs/domain.md."""

import datetime as dt
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import dates
from app.models import Car, Expense, Stage, StageChange, User
from tests.conftest import field_errors
from tests.factories import make_car, make_expense

TODAY = dt.date(2026, 12, 30)
TOO_EARLY = "Must be in 2000 or later"
TOO_LATE = "Must not be more than a year from today"
# The first and the last allowed date, with TODAY as today.
ACCEPTED = ["2000-01-01", "2027-12-30"]
REFUSED = [
    ("1999-12-31", TOO_EARLY),
    # "26" typed for the year.
    ("0026-12-30", TOO_EARLY),
    ("2027-12-31", TOO_LATE),
    ("9999-12-30", TOO_LATE),
]
# The purchase date of cars that are sold in these tests, so the first allowed sale date is not
# before it.
FIRST_DAY = dt.date(2000, 1, 1)
NEW_CAR = {"year": 2018, "make": "Toyota", "model": "Camry"}


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


# Saves what the request needs, then returns the request for a date.
Prepare = Callable[[TestClient, Session, User], Callable[[str], Response]]


def adding_car(field: str, **fields: Any) -> Prepare:
    def prepare(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
        return lambda day: client.post("/api/cars", json=NEW_CAR | fields | {field: day})

    return prepare


def editing_car(field: str) -> Prepare:
    def prepare(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
        car = make_car(db, owner, Stage.LISTED)
        return lambda day: client.patch(f"/api/cars/{car.id}", json={field: day})

    return prepare


def moving_car(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    car = make_car(db, owner)
    return lambda day: client.post(
        f"/api/cars/{car.id}/stage",
        json={"stage": Stage.BOUGHT, "date": day, "purchase_price_cents": 850_000},
    )


def adding_expense(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    car = make_car(db, owner, Stage.BOUGHT)
    return lambda day: client.post(
        f"/api/cars/{car.id}/expenses",
        json={"date": day, "category": "parts", "amount_cents": 23_450},
    )


def editing_expense(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    expense = make_expense(db, make_car(db, owner, Stage.BOUGHT))
    return lambda day: client.patch(f"/api/expenses/{expense.id}", json={"date": day})


def adding_sale(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    car = make_car(db, owner, Stage.LISTED, purchase_date=FIRST_DAY)
    return lambda day: client.post(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_250_000, "sale_date": day}
    )


def editing_sale(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    car = make_car(db, owner, Stage.SOLD, purchase_date=FIRST_DAY)
    return lambda day: client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": day})


def asking_payoffs(client: TestClient, db: Session, owner: User) -> Callable[[str], Response]:
    car = make_car(db, owner, Stage.BOUGHT)
    return lambda day: client.get(f"/api/cars/{car.id}/payoffs", params={"date": day})


BOUGHT = {"purchase_price_cents": 850_000, "purchase_date": FIRST_DAY.isoformat()}

# (what the request needs, the field it names)
CASES: dict[str, tuple[Prepare, str]] = {
    "add car, auction date": (adding_car("auction_date"), "auction_date"),
    "add car, purchase date": (
        adding_car("purchase_date", stage=Stage.BOUGHT, purchase_price_cents=850_000),
        "purchase_date",
    ),
    "add car, listed date": (
        adding_car("listed_date", stage=Stage.LISTED, **BOUGHT),
        "listed_date",
    ),
    "add car, sale date": (
        adding_car("sale_date", stage=Stage.SOLD, sale_price_cents=1_250_000, **BOUGHT),
        "sale_date",
    ),
    "edit car, auction date": (editing_car("auction_date"), "auction_date"),
    "edit car, purchase date": (editing_car("purchase_date"), "purchase_date"),
    "edit car, listed date": (editing_car("listed_date"), "listed_date"),
    "move car, date": (moving_car, "date"),
    "add expense, date": (adding_expense, "date"),
    "edit expense, date": (editing_expense, "date"),
    "add sale, sale date": (adding_sale, "sale_date"),
    "edit sale, sale date": (editing_sale, "sale_date"),
    "payoffs, date": (asking_payoffs, "date"),
}


# Accepted by the date type, then refused by a rule that stays: editing a sale refuses a date after
# today for its payoffs, even without any.
OTHER_RULES = {
    ("edit sale, sale date", "2027-12-30"): {
        "sale_date": "Must not be in the future to pay off the loans with the sale"
    },
}


def saved(db: Session) -> list[list[Any]]:
    """Every row a refused date could have changed."""
    db.rollback()
    return [
        list(db.execute(select(table).order_by(*table.primary_key)).all())
        for table in (Car.__table__, StageChange.__table__, Expense.__table__)
    ]


@pytest.mark.parametrize("day", ACCEPTED)
@pytest.mark.parametrize("case", CASES)
def test_dates_from_2000_to_a_year_from_today_are_accepted(
    client: TestClient, db: Session, owner: User, case: str, day: str
) -> None:
    prepare, _ = CASES[case]
    send = prepare(client, db, owner)

    response = send(day)

    if (case, day) in OTHER_RULES:
        assert field_errors(response) == OTHER_RULES[case, day]
        return
    assert response.status_code in (200, 201), response.json()
    assert day in response.text


@pytest.mark.parametrize(("day", "message"), REFUSED)
@pytest.mark.parametrize("case", CASES)
def test_other_dates_are_refused_at_their_field_and_nothing_is_saved(
    client: TestClient, db: Session, owner: User, case: str, day: str, message: str
) -> None:
    prepare, field = CASES[case]
    send = prepare(client, db, owner)
    before = saved(db)

    response = send(day)

    assert field_errors(response) == {field: message}
    assert saved(db) == before


@pytest.mark.parametrize(
    ("day", "status_code"),
    [("2029-02-28", 201), ("2029-03-01", 422)],
)
def test_a_year_from_a_leap_day_is_february_28(
    client: TestClient, owner: User, monkeypatch: pytest.MonkeyPatch, day: str, status_code: int
) -> None:
    monkeypatch.setattr(dates, "today", lambda: dt.date(2028, 2, 29))

    response = client.post("/api/cars", json=NEW_CAR | {"auction_date": day})

    assert response.status_code == status_code
    if status_code == 422:
        assert field_errors(response) == {"auction_date": TOO_LATE}


def test_a_saved_mistyped_date_still_reads_and_can_be_corrected(
    client: TestClient, db: Session, owner: User
) -> None:
    # Saved before dates were checked, as the year "26".
    car = make_car(
        db,
        owner,
        Stage.SOLD,
        auction_date=dt.date(26, 3, 2),
        purchase_date=dt.date(26, 3, 3),
        sale_date=dt.date(26, 5, 15),
    )
    make_expense(db, car, date=dt.date(26, 3, 10))

    detail = client.get(f"/api/cars/{car.id}")
    assert detail.status_code == 200
    assert detail.json()["sale_date"] == "0026-05-15"
    assert client.get(f"/api/cars/{car.id}/results").status_code == 200
    assert client.get(f"/api/cars/{car.id}/expenses").status_code == 200
    listed = client.get("/api/cars")
    assert listed.status_code == 200
    assert [row["id"] for row in listed.json()] == [car.id]
    export = client.get("/api/export/data.json")
    assert export.status_code == 200
    assert "0026-05-15" in export.text

    # Another field alone.
    response = client.patch(f"/api/cars/{car.id}", json={"color": "Blue"})
    assert response.status_code == 200, response.json()
    assert response.json()["color"] == "Blue"
    assert response.json()["purchase_date"] == "0026-03-03"

    # The sale first, as a sale cannot be before the purchase.
    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-05-15"})
    assert response.status_code == 200, response.json()
    response = client.patch(
        f"/api/cars/{car.id}", json={"auction_date": "2026-03-02", "purchase_date": "2026-03-03"}
    )
    assert response.status_code == 200, response.json()
    db.expire_all()
    saved_car = db.get_one(Car, car.id)
    assert (saved_car.auction_date, saved_car.purchase_date, saved_car.sale_date) == (
        dt.date(2026, 3, 2),
        dt.date(2026, 3, 3),
        dt.date(2026, 5, 15),
    )
