"""The list of cars with its figures. Each amount is worked out by hand here, and is also the same
cent as on the page it comes from."""

import datetime as dt
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import create_model
from sqlalchemy import event, update
from sqlalchemy.orm import Session

from app import dates
from app.api import inventory
from app.api.cars import CarResponse
from app.db import get_engine, get_sessionmaker
from app.models import AlertKind, AlertSnooze, Car, Loan, Stage, StageChange, User
from tests.conftest import PASSWORD
from tests.factories import (
    PURCHASE_DATE,
    build_car,
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
    make_user,
)
from tests.pictures import add, build_file, open_gate
from tests.test_alerts import TODAY, car_in, days, loan_due_on, one_of_each, snooze
from tests.test_offers import TODAY as OFFERS_TODAY
from tests.test_offers import shared_loan_cars
from tests.test_read_race import deleted_before_reading

# The factory buys every car for $8,500.00 on March 3, 2026 and sells it for $12,500.00 on May 15.
# With parts for $234.50, its total cost is $8,734.50.
COST = 873_450
# Auction fees are 10% of the bid + $50.00: $900.00 at the price paid.
ESTIMATES: dict[str, Any] = {
    "expected_sale_price_cents": 1_250_000,
    "repairs_cents": 100_000,
    "shipping_cents": 30_000,
    "selling_costs_cents": 20_000,
    "other_costs_cents": 0,
    "auction_fee_basis_points": 1_000,
    "auction_fee_fixed_cents": 5_000,
    "target_profit_cents": 200_000,
}
# 12,500.00 - 8,500.00 - 900.00 - 300.00 - 1,000.00 - 200.00, with the parts still under the plan.
EXPECTED_PROFIT = 160_000
# A max bid of $7,000.00: 12,500.00 - 7,000.00 - 750.00 - 1,000.00 - 300.00 - 200.00.
MAX_BID = 700_000
PROFIT_AT_MAX_BID = 325_000

FIGURES = {"total_cost_cents", "days_held", "profit_cents", "profit_kind", "alert", "photo_id"}
NONE = {"total_cost_cents": None, "days_held": None, "profit_cents": None, "profit_kind": None}
UNSOLD = [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED]


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> Callable[[dt.date], None]:
    def to(day: dt.date) -> None:
        monkeypatch.setattr(dates, "today", lambda: day)

    to(TODAY)
    return to


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def get(client: TestClient, path: str, **params: Any) -> Any:
    response = client.get(f"/api{path}", params=params)
    assert response.status_code == 200, response.json()
    return response.json()


def rows(client: TestClient, **params: Any) -> dict[int, dict[str, Any]]:
    return {row["id"]: row for row in get(client, "/inventory", **params)}


def money(row: dict[str, Any]) -> dict[str, Any]:
    return {name: row[name] for name in NONE}


def profit(row: dict[str, Any]) -> tuple[int | None, str | None]:
    return row["profit_cents"], row["profit_kind"]


def estimate(client: TestClient, car: Car, **fields: Any) -> None:
    response = client.put(f"/api/cars/{car.id}/bid-estimates", json=ESTIMATES | fields)
    assert response.status_code == 200, response.json()


def with_parts(db: Session, owner: User, stage: str, **fields: Any) -> Car:
    car = make_car(db, owner, stage, **fields)
    make_expense(db, car)
    return car


def check_pages(client: TestClient, row: dict[str, Any]) -> None:
    """Every figure is the one that the pages of the car and Home give."""
    page = f"/cars/{row['id']}"
    cents, kind = profit(row)
    if row["stage"] in ("bidding", "lost"):
        assert client.get(f"/api{page}/results").status_code == 409
        assert (row["total_cost_cents"], row["days_held"]) == (None, None)
    else:
        results = get(client, f"{page}/results")
        assert row["total_cost_cents"] == results["total_cost_cents"]
        assert row["days_held"] == results["days_held"]
    if kind == "at_max_bid":
        at_bid = get(client, f"{page}/bid-estimates/at", bid_cents=row["max_bid_cents"])
        assert cents == at_bid["profit_cents"]
    elif kind == "at_asking":
        sale = get(client, f"{page}/sale-at", price_cents=row["asking_price_cents"])
        assert cents == sale["profit_cents"]
    elif kind == "expected":
        assert cents == get(client, f"{page}/comparison")["expected_profit_cents"]
    elif kind == "realized":
        assert cents == get(client, f"{page}/results")["profit_cents"]
        assert cents == get(client, f"{page}/comparison")["profit_cents"]
        sold = get(client, "/summary")["recently_sold"]
        assert cents in [s["profit_cents"] for s in sold if s["car"]["id"] == row["id"]]


# One figure in each stage


def test_bidding_is_at_the_cars_own_max_bid(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BIDDING, max_bid_cents=MAX_BID)
    estimate(client, car)
    # The highest bid that reaches the target is another one.
    calculated = get(client, f"/cars/{car.id}/bid-estimates")["max_bid"]["max_bid_cents"]
    assert calculated != MAX_BID

    row = rows(client)[car.id]

    assert money(row) == NONE | {"profit_cents": PROFIT_AT_MAX_BID, "profit_kind": "at_max_bid"}
    check_pages(client, row)


@pytest.mark.parametrize("stage", [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR])
def test_bought_to_repair_is_expected(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    """Also with an asking price, which counts once the car is listed."""
    car = with_parts(db, owner, stage, asking_price_cents=1_100_000, max_bid_cents=MAX_BID)
    estimate(client, car)

    row = rows(client)[car.id]

    assert money(row) == {
        "total_cost_cents": COST,
        "days_held": (TODAY - PURCHASE_DATE).days,
        "profit_cents": EXPECTED_PROFIT,
        "profit_kind": "expected",
    }
    check_pages(client, row)


def test_expected_is_lower_once_the_repairs_are_over_the_plan(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    estimate(client, car)
    make_expense(db, car, amount_cents=130_000)

    row = rows(client)[car.id]

    assert profit(row) == (EXPECTED_PROFIT - 30_000, "expected")
    check_pages(client, row)


def test_listed_is_at_the_asking_price(client: TestClient, owner: User, db: Session) -> None:
    """Not the expected profit of its estimates, and without their selling costs."""
    car = with_parts(db, owner, Stage.LISTED, asking_price_cents=1_100_000)
    estimate(client, car)

    row = rows(client)[car.id]

    assert profit(row) == (226_550, "at_asking")
    assert row["total_cost_cents"] == COST
    check_pages(client, row)


def test_listed_without_an_asking_price_is_expected(
    client: TestClient, owner: User, db: Session
) -> None:
    car = with_parts(db, owner, Stage.LISTED)
    estimate(client, car)

    row = rows(client)[car.id]

    assert profit(row) == (EXPECTED_PROFIT, "expected")
    check_pages(client, row)


@pytest.mark.parametrize(("price", "cents"), [(1_250_000, 376_550), (800_000, -73_450)])
def test_sold_is_realized(
    client: TestClient, owner: User, db: Session, price: int, cents: int
) -> None:
    car = with_parts(db, owner, Stage.SOLD, sale_price_cents=price, asking_price_cents=1_300_000)
    estimate(client, car)

    row = rows(client)[car.id]

    # Held from March 3 to May 15, not to today.
    assert money(row) == {
        "total_cost_cents": COST,
        "days_held": 73,
        "profit_cents": cents,
        "profit_kind": "realized",
    }
    check_pages(client, row)


def test_lost_has_no_figures(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(
        db, owner, Stage.LOST, max_bid_cents=MAX_BID, asking_price_cents=1, lost_sold_for_cents=1
    )
    estimate(client, car)

    row = rows(client)[car.id]

    assert money(row) == NONE
    assert (row["alert"], row["photo_id"]) == (None, None)
    check_pages(client, row)


@pytest.mark.parametrize(
    ("stage", "fields", "estimates"),
    [
        (Stage.BIDDING, {"max_bid_cents": MAX_BID}, None),
        (Stage.BIDDING, {"max_bid_cents": MAX_BID}, {"expected_sale_price_cents": None}),
        (Stage.BIDDING, {}, {}),
        # A price that only counts later.
        (Stage.BIDDING, {"asking_price_cents": 1_100_000}, {}),
        *(
            (stage, fields, estimates)
            for stage in (Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR)
            for fields in ({"asking_price_cents": 1_100_000, "max_bid_cents": MAX_BID},)
            for estimates in (None, {"expected_sale_price_cents": None})
        ),
        (Stage.LISTED, {"max_bid_cents": MAX_BID}, None),
        (Stage.LISTED, {"max_bid_cents": MAX_BID}, {"expected_sale_price_cents": None}),
    ],
)
def test_nothing_is_guessed(
    client: TestClient,
    owner: User,
    db: Session,
    stage: Stage,
    fields: dict[str, Any],
    estimates: dict[str, Any] | None,
) -> None:
    defaults = {"auction_fee_basis_points": 1_000, "auction_fee_fixed_cents": 5_000}
    saved = client.put("/api/bid-defaults", json=defaults | {"target_profit_cents": 200_000})
    assert saved.status_code == 200
    car = make_car(db, owner, stage, **fields)
    if estimates is not None:
        estimate(client, car, **estimates)

    row = rows(client)[car.id]

    assert profit(row) == (None, None)
    check_pages(client, row)


def test_zero_is_an_amount(client: TestClient, owner: User, db: Session) -> None:
    bidding = make_car(db, owner, Stage.BIDDING, max_bid_cents=0)
    estimate(client, bidding)
    repair = make_car(db, owner, Stage.REPAIR)
    estimate(client, repair, expected_sale_price_cents=0)
    listed = with_parts(db, owner, Stage.LISTED, asking_price_cents=0)
    sold = with_parts(db, owner, Stage.SOLD, sale_price_cents=0)
    free = make_car(db, owner, Stage.LISTED, purchase_price_cents=0, asking_price_cents=0)

    found = rows(client)

    # Only the fixed auction fee of $50.00 and the other estimates are left to pay.
    assert profit(found[bidding.id]) == (1_095_000, "at_max_bid")
    assert profit(found[repair.id]) == (EXPECTED_PROFIT - 1_250_000, "expected")
    assert profit(found[listed.id]) == (-COST, "at_asking")
    assert profit(found[sold.id]) == (-COST, "realized")
    assert found[free.id]["total_cost_cents"] == 0
    assert profit(found[free.id]) == (0, "at_asking")
    for row in found.values():
        check_pages(client, row)


# Loans


def shared_by_four(db: Session, owner: User) -> tuple[Loan, list[Car]]:
    """An overdue loan with interest and fees for a car in repair, a listed one whose share is paid
    off, a listed one that still owes, and a sold one. The first payment was due 10 days ago."""
    cars = [
        car_in(db, owner, Stage.REPAIR, purchase_date=days(-20)),
        car_in(db, owner, Stage.LISTED, purchase_date=days(-20), asking_price_cents=1_100_000),
        car_in(db, owner, Stage.LISTED, purchase_date=days(-20), asking_price_cents=1_100_001),
        car_in(db, owner, Stage.SOLD, purchase_date=days(-20), sale_date=days(-5)),
    ]
    loan = make_loan(
        db,
        owner,
        dict(zip(cars, (333_333, 100_000, 250_001, 199_999), strict=True)),
        start_date=days(-20),
        first_due_date=days(-10),
        apr_basis_points=1_275,
        fees_cents=10_001,
    )
    make_loan_payment(db, loan, date=days(-15), amount_cents=110_000, car_id=cars[1].id)
    make_loan_payment(db, loan, date=days(-8), amount_cents=12_345)
    return loan, cars


def test_a_shared_loan_is_the_same_cent_as_on_the_pages(
    client: TestClient, owner: User, db: Session
) -> None:
    _, (repair, *others) = shared_by_four(db, owner)
    estimate(client, repair)
    found = rows(client)

    assert [found[car.id]["profit_kind"] for car in (repair, *others)] == [
        "expected",
        "at_asking",
        "at_asking",
        "realized",
    ]
    for row in found.values():
        # It counts the interest and fees, so this is not only the purchase price.
        assert row["total_cost_cents"] > 850_000
        check_pages(client, row)


def test_at_asking_leaves_the_loans_as_they_are(
    client: TestClient, owner: User, db: Session, set_today: Callable[[dt.date], None]
) -> None:
    """Paying off this shared loan with the sale gives the first car a cent more."""
    set_today(OFFERS_TODAY)
    first, second, third = shared_loan_cars(db, owner, 3, 40)
    for car in (first, second, third):
        car.asking_price_cents = 1_000_000
    db.commit()
    with_payoff = get(client, f"/cars/{first.id}/sale-at", price_cents=1_000_000)["with_payoff"]
    assert with_payoff["profit_cents"] == 150_000

    found = rows(client)

    assert [found[car.id]["profit_cents"] for car in (first, second, third)] == [
        149_999,
        150_000,
        150_000,
    ]
    for row in found.values():
        check_pages(client, row)


# Alerts


def test_every_kind_on_its_car(
    client: TestClient, owner: User, db: Session, tmp_path: Path
) -> None:
    backup = tmp_path / "unused"
    backup.write_text("")
    expected = one_of_each(db, owner, backup)
    assert get(client, "/alerts")["alerts"] == list(expected.values())

    shown = {
        row["alert"]["kind"]: (row["id"], row["alert"])
        for row in get(client, "/inventory")
        if row["alert"] is not None
    }

    # Every kind but the backup, which is about no car.
    assert set(shown) == set(AlertKind) - {"backup"}
    for kind, (car_id, alert) in shown.items():
        listed = expected[kind]
        # Nothing else, such as the lender.
        assert alert == {name: listed[name] for name in ("kind", "date", "amount_cents")}
        if listed["car"] is not None:
            assert car_id == listed["car"]["id"]
        else:
            loan = get(client, f"/loans/{listed['loan']['id']}")
            assert [car["id"] for car in loan["cars"]] == [car_id]


def test_an_overdue_loan_is_on_each_unsold_car(
    client: TestClient, owner: User, db: Session
) -> None:
    loan, (repair, paid_off, listed, sold) = shared_by_four(db, owner)
    page = get(client, f"/loans/{loan.id}")
    # $750.00 was due, and the payment for one car does not count toward it.
    assert page["overdue_cents"] == 75_000 - 12_345
    overdue = {"kind": "loan_overdue", "date": None, "amount_cents": page["overdue_cents"]}

    found = rows(client)

    for car in (repair, paid_off, listed):
        assert found[car.id]["alert"] == overdue
    # Its own share, not the whole loan.
    [own] = [a for a in get(client, "/alerts")["alerts"] if a["kind"] == "sold_loan_open"]
    assert own["car"]["id"] == sold.id
    assert 0 < own["amount_cents"] < 199_999 + 10_001
    assert found[sold.id]["alert"] == {
        "kind": "sold_loan_open",
        "date": days(-5).isoformat(),
        "amount_cents": own["amount_cents"],
    }


@pytest.mark.parametrize("stage", UNSOLD)
def test_a_due_payment_is_on_each_unsold_car(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    loan = loan_due_on(db, owner, days(7))
    other = car_in(db, owner, stage)
    sold = car_in(db, owner, Stage.SOLD)
    both = make_loan(
        db,
        owner,
        {other: 100_000, sold: 100_000},
        start_date=days(-20),
        first_due_date=days(3),
        apr_basis_points=0,
        fees_cents=0,
    )
    due = {"kind": "loan_due", "amount_cents": 75_000}

    found = rows(client)

    assert found[loan.shares[0].car_id]["alert"] == due | {"date": days(7).isoformat()}
    assert found[other.id]["alert"] == due | {"date": days(3).isoformat()}
    assert found[sold.id]["alert"]["kind"] == "sold_loan_open"

    # Snoozed for the loan, so for every car on it. The other loan stays.
    assert snooze(client, "loan_due", days(1), loan_id=both.id).status_code == 200
    found = rows(client)
    assert found[other.id]["alert"] is None
    assert found[loan.shares[0].car_id]["alert"] is not None


def test_the_most_urgent_alert_and_then_the_next(
    client: TestClient, owner: User, db: Session, set_today: Callable[[dt.date], None]
) -> None:
    """A pickup is above a missing title, and both are about one car."""
    car = car_in(db, owner, Stage.BOUGHT, purchase_date=days(-30), pickup_deadline=days(2))
    pickup = {"kind": "pickup", "date": days(2).isoformat(), "amount_cents": None}
    title = {"kind": "title", "date": days(-30).isoformat(), "amount_cents": None}
    assert rows(client)[car.id]["alert"] == pickup

    assert snooze(client, "pickup", days(1), car_id=car.id).status_code == 200
    assert rows(client)[car.id]["alert"] == title
    assert snooze(client, "title", days(9), car_id=car.id).status_code == 200
    assert rows(client)[car.id]["alert"] is None

    # The snooze of the pickup is over, and the other one not.
    set_today(days(1))
    assert rows(client)[car.id]["alert"] == pickup

    # A snooze belongs to the date it was made for.
    assert snooze(client, "pickup", days(8), car_id=car.id).status_code == 200
    assert rows(client)[car.id]["alert"] is None
    db.execute(update(Car).where(Car.id == car.id).values(pickup_deadline=days(3)))
    db.commit()
    assert rows(client)[car.id]["alert"] == pickup | {"date": days(3).isoformat()}


# Photos


def test_the_first_photo(client: TestClient, owner: User, db: Session, status_dir: Path) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    without = make_car(db, owner, Stage.REPAIR)
    expense = make_expense(db, car)
    open_gate(status_dir)
    # A receipt is older than the photos.
    assert add(client, f"/api/expenses/{expense.id}/files").status_code == 201
    first, second = (add(client, f"/api/cars/{car.id}/photos").json()["id"] for _ in range(2))
    assert add(client, f"/api/expenses/{make_expense(db, without).id}/files").status_code == 201
    # Reading does not need the gate.
    for file in status_dir.iterdir():
        file.unlink()

    found = rows(client)

    photos = get(client, f"/cars/{car.id}/photos")
    assert photos["can_add"] is False
    assert found[car.id]["photo_id"] == first == photos["photos"][0]["id"]
    assert found[without.id]["photo_id"] is None
    small = client.get(f"/api/files/{first}/small")
    assert (small.status_code, small.headers["content-type"]) == (200, "image/jpeg")

    assert client.delete(f"/api/files/{first}").status_code == 204
    assert rows(client)[car.id]["photo_id"] == second

    other = make_user(db)
    login = {"email": other.email, "password": PASSWORD}
    assert client.post("/api/auth/login", json=login).status_code == 200
    assert client.get(f"/api/files/{second}/small").status_code == 404
    assert rows(client) == {}


@pytest.mark.parametrize("stage", list(Stage))
def test_a_photo_in_every_stage(client: TestClient, owner: User, db: Session, stage: Stage) -> None:
    car = make_car(db, owner, stage)
    photo = build_file(owner, car_id=car.id)
    db.add(photo)
    db.commit()

    assert rows(client)[car.id]["photo_id"] == photo.id


# Other users


def test_nothing_of_another_user(
    client: TestClient,
    owner: User,
    db: Session,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mine = car_in(db, owner, Stage.BOUGHT, pickup_deadline=TODAY)
    before = get(client, "/inventory")
    assert [row["id"] for row in before] == [mine.id]

    other = make_user(db)
    backup = tmp_path / "unused"
    backup.write_text("")
    theirs = one_of_each(db, other, backup)
    their_car = theirs["pickup"]["car"]["id"]
    db.add(build_file(other, car_id=their_car))
    # Nothing can save these two. They show that each is read for the user, not only by the car.
    db.add(build_file(other, car_id=mine.id))
    db.add(
        AlertSnooze(
            user_id=other.id, kind=AlertKind.PICKUP, car_id=mine.id, date=TODAY, until=days(5)
        )
    )
    db.commit()
    asked: set[int] = set()
    results_of_cars = inventory.results_of_cars

    def record(db: Session, cars: Any, today: dt.date) -> Any:
        asked.update(car.id for car in cars)
        return results_of_cars(db, cars, today)

    monkeypatch.setattr(inventory, "results_of_cars", record)

    assert get(client, "/inventory") == before
    assert asked == {mine.id}

    login = {"email": other.email, "password": PASSWORD}
    assert client.post("/api/auth/login", json=login).status_code == 200
    found = rows(client)
    assert mine.id not in found
    assert found[their_car]["photo_id"] is not None


# The same list as GET /cars


@pytest.fixture
def one_in_each_stage(db: Session, owner: User) -> dict[str, Car]:
    """Added in the order of the stages, with an expense as the newest activity of the second."""
    cars = {
        stage.value: make_car(db, owner, stage, model=f"Camry {number}", lot_number=f"LOT{number}")
        for number, stage in enumerate(Stage)
    }
    make_expense(db, cars["bought"])
    return cars


@pytest.mark.parametrize(
    "params",
    [
        {},
        *({"stage": stage.value} for stage in Stage),
        {"stage": ["bidding", "listed", "sold"]},
        {"q": "camry"},
        {"q": "toyota 3"},
        {"q": "lot5"},
        {"q": "%"},
        {"q": "nothing like it"},
        {"q": "camry", "stage": ["repair", "lost"]},
    ],
    ids=str,
)
def test_the_same_cars_in_the_same_order(
    client: TestClient, one_in_each_stage: dict[str, Car], params: dict[str, Any]
) -> None:
    cars = get(client, "/cars", **params)
    found = get(client, "/inventory", **params)

    assert [row["id"] for row in found] == [car["id"] for car in cars]
    # Everything else of the car is the same too.
    for row, car in zip(found, cars, strict=True):
        shown = row.keys() - FIGURES
        assert shown and {name: row[name] for name in shown} == {name: car[name] for name in shown}


def test_a_wrong_stage_is_refused_as_for_the_cars(client: TestClient, owner: User) -> None:
    answers = [client.get(f"/api/{path}?stage=stolen") for path in ("cars", "inventory")]

    assert [answer.status_code for answer in answers] == [422, 422]
    assert answers[0].json() == answers[1].json()


def test_a_filter_does_not_change_a_car(client: TestClient, owner: User, db: Session) -> None:
    """The loan is shared with cars that the filter leaves out."""
    _, cars = shared_by_four(db, owner)
    found = rows(client)

    for car in cars:
        assert rows(client, stage=car.stage)[car.id] == found[car.id]


# What is never in the answer


def test_the_fields(client: TestClient, owner: User, db: Session) -> None:
    """With and without the text that #155 takes off a car. "notes" is never a field."""
    make_car(db, owner)
    [row] = get(client, "/inventory")

    assert "notes" not in row
    assert set(row) - FIGURES == set(CarResponse.model_fields) - {"notes"}


@pytest.mark.parametrize("has_notes", [True, False])
def test_no_notes_whatever_the_cars_list_has(
    client: TestClient, owner: User, db: Session, monkeypatch: pytest.MonkeyPatch, has_notes: bool
) -> None:
    """A car as GET /cars gives it before #155, and after it."""
    make_car(db, owner, Stage.REPAIR)
    before = get(client, "/inventory")
    fields: dict[str, Any] = {
        name: (field.annotation, ...)
        for name, field in CarResponse.model_fields.items()
        if name != "notes"
    }
    if has_notes:
        fields["notes"] = (str, "Private words")
    listed = create_model("Listed", **fields)
    list_cars = inventory.list_cars

    def as_then(*args: Any) -> list[Any]:
        return [listed(**car.model_dump(exclude={"notes"})) for car in list_cars(*args)]

    monkeypatch.setattr(inventory, "list_cars", as_then)
    response = client.get("/api/inventory")

    assert response.json() == before
    assert "notes" not in response.json()[0]
    assert "Private words" not in response.text


# Something changes between two of the queries


@pytest.fixture
def before_the_list(monkeypatch: pytest.MonkeyPatch) -> Callable[[Callable[[Session], None]], None]:
    """Save a change once, after the figures are read and before the list is."""
    list_cars = inventory.list_cars

    def change_first(change: Callable[[Session], None]) -> None:
        def changed(*args: Any) -> Any:
            monkeypatch.setattr(inventory, "list_cars", list_cars)
            with get_sessionmaker()() as other:
                change(other)
                other.commit()
            return list_cars(*args)

        monkeypatch.setattr(inventory, "list_cars", changed)

    return change_first


@pytest.mark.parametrize(
    ("asked", "shown"),
    [
        (["listed"], False),
        (["repair"], False),
        (["bidding", "listed"], False),
        # It shows as it was first read, which was asked for.
        (["repair", "listed"], True),
        ([], True),
    ],
)
def test_a_car_that_moves_between_the_two_reads(
    client: TestClient,
    owner: User,
    db: Session,
    before_the_list: Callable[[Callable[[Session], None]], None],
    asked: list[str],
    shown: bool,
) -> None:
    """A filter never gives a car that shows another stage."""
    car = with_parts(db, owner, Stage.REPAIR, asking_price_cents=1_100_000)
    estimate(client, car)
    stays = {stage: make_car(db, owner, stage).id for stage in (Stage.REPAIR, Stage.LISTED)}
    before = rows(client)[car.id]

    def move(other: Session) -> None:
        other.execute(update(Car).where(Car.id == car.id).values(stage=Stage.LISTED))
        other.add(StageChange(car_id=car.id, stage=Stage.LISTED, date=TODAY))

    before_the_list(move)
    found = rows(client, stage=asked)

    assert (car.id in found) is shown
    if asked:
        assert {row["stage"] for row in found.values()} <= set(asked)
    for stage, car_id in stays.items():
        assert (car_id in found) is (not asked or stage in asked)
    if shown:
        # The stage and the figures belong together.
        assert found[car.id]["stage"] == "repair"
        assert money(found[car.id]) == money(before)

    after = rows(client, stage=["listed"])[car.id]
    assert (after["stage"], profit(after)) == ("listed", (226_550, "at_asking"))


def test_a_car_that_is_added_between_the_two_reads(
    client: TestClient,
    owner: User,
    db: Session,
    before_the_list: Callable[[Callable[[Session], None]], None],
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    def add_car(other: Session) -> None:
        new = build_car(owner, Stage.REPAIR)
        new.stage_changes.append(StageChange(stage=Stage.REPAIR, date=TODAY))
        other.add(new)

    before_the_list(add_car)

    assert list(rows(client)) == [car.id]
    assert len(rows(client)) == 2


TABLES = [
    "loans",
    "bid_estimates",
    "expenses",
    "paperwork_items",
    "alert_snoozes",
    "files",
    "stage_changes",
]


@pytest.mark.parametrize("table", TABLES)
def test_a_car_deleted_between_two_queries(
    client: TestClient, owner: User, db: Session, table: str
) -> None:
    """It is left out with everything about it, and never a 500."""
    shared_by_four(db, owner)
    target = with_parts(db, owner, Stage.BOUGHT, pickup_deadline=TODAY)
    estimate(client, target)
    db.add(build_file(owner, car_id=target.id))
    db.commit()
    assert target.id in rows(client)

    with deleted_before_reading(table, target) as deleted:
        answer = get(client, "/inventory")

    assert deleted == [target.id]
    assert answer == get(client, "/inventory")
    assert target.id not in [row["id"] for row in answer]


@pytest.mark.parametrize("table", ["loan_shares", "loan_payments", "alert_snoozes", "files"])
def test_a_loan_deleted_between_two_queries(
    client: TestClient, owner: User, db: Session, table: str
) -> None:
    loan, cars = shared_by_four(db, owner)

    with deleted_before_reading(table, loan) as deleted:
        answer = rows(client)

    assert deleted == [loan.id]
    assert set(answer) == {car.id for car in cars}
    for car in cars:
        assert rows(client)[car.id]["total_cost_cents"] == 850_000


# Queries


def everything(client: TestClient, db: Session, owner: User, backup: Path) -> None:
    """A car in every stage and one for each alert, with all that is read for them."""
    backup.write_text("")
    one_of_each(db, owner, backup)
    loan, cars = shared_by_four(db, owner)
    cars += [make_car(db, owner, stage, max_bid_cents=MAX_BID) for stage in Stage]
    for car in cars:
        estimate(client, car)
        db.add(build_file(owner, car_id=car.id))
        if car.stage not in (Stage.BIDDING, Stage.LOST):
            make_expense(db, car)
    db.commit()
    due = loan_due_on(db, owner, days(2))
    make_loan_payment(db, due, date=TODAY, amount_cents=1)
    assert snooze(client, "loan_due", days(9), loan_id=due.id).status_code == 200


def test_queries_do_not_grow_with_the_cars(
    client: TestClient, owner: User, db: Session, tmp_path: Path, queries: list[str]
) -> None:
    everything(client, db, owner, tmp_path / "unused")
    queries.clear()
    few = len(get(client, "/inventory"))
    with_few = list(queries)
    for _ in range(8):
        everything(client, db, owner, tmp_path / "unused")

    queries.clear()
    found = get(client, "/inventory")

    assert len(found) == 9 * few
    assert {row["stage"] for row in found} == set(Stage)
    assert len(queries) == len(with_few)
    # It only reads, and holds nothing.
    for sql in queries:
        assert sql.split()[0] == "SELECT", sql
        assert "FOR UPDATE" not in sql and "FOR SHARE" not in sql
