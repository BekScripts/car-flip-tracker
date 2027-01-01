import datetime as dt
import json
import logging
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError, ProgrammingError
from sqlalchemy.orm import Session

from app import dates
from app.api.fields import MAX_INTEGER
from app.db import Base, get_engine
from app.models import Car, ExpenseCategory, Loan, Offer, Stage, User
from tests.conftest import field_errors
from tests.factories import (
    PURCHASE_DATE,
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
    make_user,
)

TODAY = dt.date(2026, 6, 15)
YESTERDAY = TODAY - dt.timedelta(days=1)
TOMORROW = TODAY + dt.timedelta(days=1)
NEXT_MONTH = dt.date(2026, 7, 15)
# Made up, like every name and number here. 555-01xx numbers are reserved for fiction.
BUYER = "Jordan Example"
PHONE = "+1 (305) 555-0142 ext. 7"
FIGURES = ("profit_cents", "return_basis_points", "cash_left_cents")


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def sale_at(client: TestClient, car: Car | int, price_cents: int, **params: Any) -> dict[str, Any]:
    car_id = car if isinstance(car, int) else car.id
    response = client.get(
        f"/api/cars/{car_id}/sale-at", params={"price_cents": price_cents} | params
    )
    assert response.status_code == 200, response.json()
    return response.json()


def results_of(client: TestClient, car_id: int) -> dict[str, Any]:
    response = client.get(f"/api/cars/{car_id}/results")
    assert response.status_code == 200, response.json()
    return response.json()


def results_after_a_sale(
    client: TestClient, car_id: int, price_cents: int, pay_off_loans: bool, **fields: Any
) -> dict[str, Any]:
    """Record the sale, today unless the fields say otherwise, read the car's results, and undo
    the sale again, with the expense of its selling fees."""
    before = expense_ids(client, car_id)
    sale = client.post(
        f"/api/cars/{car_id}/sale",
        json={"sale_price_cents": price_cents, "pay_off_loans": pay_off_loans} | fields,
    )
    assert sale.status_code == 200, sale.json()
    found = results_of(client, car_id)
    assert client.delete(f"/api/cars/{car_id}/sale").status_code == 200
    for expense_id in expense_ids(client, car_id) - before:
        assert client.delete(f"/api/expenses/{expense_id}").status_code in (200, 204)
    return found


def expense_ids(client: TestClient, car_id: int) -> set[int]:
    response = client.get(f"/api/cars/{car_id}/expenses")
    assert response.status_code == 200, response.json()
    return {expense["id"] for expense in response.json()["expenses"]}


def figures(body: dict[str, Any]) -> dict[str, Any]:
    return {key: body[key] for key in FIGURES}


def offers_of(client: TestClient, car: Car | int) -> dict[str, Any]:
    car_id = car if isinstance(car, int) else car.id
    response = client.get(f"/api/cars/{car_id}/offers")
    assert response.status_code == 200, response.json()
    return response.json()


def add_offer(client: TestClient, car: Car, **body: Any) -> dict[str, Any]:
    response = client.post(f"/api/cars/{car.id}/offers", json={"amount_cents": 900_000} | body)
    assert response.status_code == 201, response.json()
    return response.json()


def saved_offers(db: Session) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(Offer)) or 0


def row_counts(db: Session) -> dict[str, int]:
    db.expire_all()
    return {
        table.name: db.scalar(select(func.count()).select_from(table)) or 0
        for table in Base.metadata.sorted_tables
    }


# What a sale at a price would bring


def no_loan(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED, asking_price_cents=1_150_000)
    make_expense(db, car, amount_cents=23_450)
    make_expense(db, car, category=ExpenseCategory.SHIPPING, amount_cents=61_000)
    return car


def total_cost_of_zero(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.BOUGHT, purchase_price_cents=0)


def one_loan(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.REPAIR)
    make_expense(db, car)
    loan = make_loan(db, owner, {car: 700_001}, apr_basis_points=899)
    make_loan_payment(db, loan, amount_cents=75_000)
    return car


def two_loans(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_003}, apr_basis_points=1_199, fees_cents=9_999)
    later = make_loan(
        db,
        owner,
        {car: 200_007},
        lender="Harbor Credit",
        start_date=dt.date(2026, 4, 1),
        first_due_date=dt.date(2026, 5, 1),
        apr_basis_points=649,
    )
    make_loan_payment(db, later, date=dt.date(2026, 5, 1), amount_cents=20_000)
    return car


def shared_loan(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR, purchase_price_cents=410_000)
    loan = make_loan(db, owner, {car: 500_042, other: 400_003}, apr_basis_points=899)
    make_loan_payment(db, loan, amount_cents=75_000)
    # Paid for this car alone today, before the sale: it is paid out of the sale.
    make_loan_payment(db, loan, date=TODAY, amount_cents=10_001, car_id=car.id)
    return car


def paid_off_loan(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 300_000}, apr_basis_points=0, fees_cents=0)
    make_loan_payment(db, loan, amount_cents=300_000)
    return car


def refunds(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED)
    make_expense(db, car, amount_cents=80_000)
    make_expense(db, car, amount_cents=12_345, is_refund=True)
    make_expense(db, car, date=TODAY, amount_cents=4_321, is_refund=True)
    make_expense(
        db,
        car,
        category=ExpenseCategory.ADVERTISING,
        date=NEXT_MONTH,
        amount_cents=999,
        is_refund=True,
    )
    return car


def expense_dates(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.LISTED)
    for date, cents in [(YESTERDAY, 10_100), (TODAY, 20_200), (NEXT_MONTH, 30_300)]:
        make_expense(db, car, category=ExpenseCategory.STORAGE, date=date, amount_cents=cents)
    return car


def payments_over_time(db: Session, owner: User) -> Car:
    """A shared loan with payments before, on and after the dates of SALE_DATES."""
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR, purchase_price_cents=410_000)
    loan = make_loan(db, owner, {car: 300_017, other: 400_003}, apr_basis_points=1_799)
    for month in (3, 4, 5, 6):
        make_loan_payment(db, loan, date=dt.date(2026, month, 10), amount_cents=60_007)
    make_loan_payment(db, loan, date=dt.date(2026, 5, 20), amount_cents=5_003, car_id=car.id)
    make_loan_payment(db, loan, date=dt.date(2026, 5, 21), amount_cents=7_001, car_id=other.id)
    make_expense(db, car, date=dt.date(2026, 4, 9), amount_cents=1_001)
    make_expense(db, car, date=dt.date(2026, 4, 10), amount_cents=2_002)
    make_expense(db, car, date=dt.date(2026, 4, 11), amount_cents=4_004)
    make_expense(db, car, date=dt.date(2026, 5, 1), amount_cents=503, is_refund=True)
    return car


def everything(db: Session, owner: User) -> Car:
    car = shared_loan(db, owner)
    make_loan(db, owner, {car: 123_457}, lender="Harbor Credit", apr_basis_points=2_399)
    for date, cents in [(YESTERDAY, 10_100), (TODAY, 20_200), (NEXT_MONTH, 30_300)]:
        make_expense(db, car, date=date, amount_cents=cents)
        make_expense(db, car, date=date, amount_cents=cents // 3, is_refund=True)
    return car


CARS: dict[str, Callable[[Session, User], Car]] = {
    "no loan": no_loan,
    "total cost of 0": total_cost_of_zero,
    "one loan": one_loan,
    "two loans": two_loans,
    "shared loan": shared_loan,
    "paid off loan": paid_off_loan,
    "refunds": refunds,
    "expenses dated yesterday, today and next month": expense_dates,
    "payments and expenses over time": payments_over_time,
    "all of them": everything,
}


@pytest.mark.parametrize("difference", [123_456, 1, 0, -1, -98_765], ids=str)
@pytest.mark.parametrize("make", CARS.values(), ids=CARS.keys())
def test_a_sale_at_a_price_says_what_recording_it_today_would(
    client: TestClient,
    owner: User,
    db: Session,
    make: Callable[[Session, User], Car],
    difference: int,
) -> None:
    car_id = make(db, owner).id
    before = results_of(client, car_id)
    price = max(0, before["break_even_cents"] + difference)
    payoffs = client.get(f"/api/cars/{car_id}/payoffs").json()

    body = sale_at(client, car_id, price)

    assert body["price_cents"] == price
    assert body["break_even_cents"] == before["break_even_cents"]
    assert body["profit_cents"] == price - body["break_even_cents"]
    assert body["loan_payoff_cents"] == payoffs["total_cents"]
    without_payoff = results_after_a_sale(client, car_id, price, pay_off_loans=False)
    assert figures(body) == figures(without_payoff)
    assert body["break_even_cents"] == without_payoff["break_even_cents"]
    if payoffs["payoffs"]:
        with_payoff = results_after_a_sale(client, car_id, price, pay_off_loans=True)
        assert body["with_payoff"] == figures(with_payoff)
        # Both lower by the same amount: the payoff minus what the results count as owed.
        assert (
            body["profit_cents"] - body["with_payoff"]["profit_cents"]
            == body["cash_left_cents"] - body["with_payoff"]["cash_left_cents"]
        )
    else:
        assert body["with_payoff"] is None
    # Recording and undoing the sales left the figures as they were.
    assert results_of(client, car_id) == before


def test_a_price_at_the_break_even_makes_exactly_no_profit(
    client: TestClient, owner: User, db: Session
) -> None:
    for make in CARS.values():
        car = make(db, owner)
        break_even = results_of(client, car.id)["break_even_cents"]

        body = sale_at(client, car, break_even)

        assert body["profit_cents"] == 0
        assert body["return_basis_points"] == (None if break_even == 0 else 0)


def test_a_total_cost_of_0_has_no_return(client: TestClient, owner: User, db: Session) -> None:
    car = total_cost_of_zero(db, owner)

    assert sale_at(client, car, 500_000) == {
        "price_cents": 500_000,
        "break_even_cents": 0,
        "profit_cents": 500_000,
        "return_basis_points": None,
        "loan_payoff_cents": 0,
        "cash_left_cents": 500_000,
        "with_payoff": None,
    }


def test_cash_left_is_not_the_profit_plus_the_money_tied_up(
    client: TestClient, owner: User, db: Session
) -> None:
    """An expense dated today or later is paid out of the sale."""
    car = expense_dates(db, owner)
    tied_up = results_of(client, car.id)["money_tied_up_cents"]

    body = sale_at(client, car, 1_000_000)

    assert body["cash_left_cents"] == 1_000_000 - 20_200 - 30_300
    assert body["cash_left_cents"] - tied_up == body["profit_cents"] - 20_200 - 30_300


# A sale on another date, and with selling fees

SALE_DATES = {
    "today": TODAY,
    "yesterday": YESTERDAY,
    "a day with payments and expenses": dt.date(2026, 4, 10),
    "before most payments": dt.date(2026, 3, 20),
    "the purchase date": PURCHASE_DATE,
    "next month": NEXT_MONTH,
}


@pytest.mark.parametrize("fees", [0, 12_345], ids=["no fees", "fees"])
@pytest.mark.parametrize("on", SALE_DATES.values(), ids=SALE_DATES.keys())
@pytest.mark.parametrize("make", CARS.values(), ids=CARS.keys())
def test_a_sale_on_a_date_with_fees_says_what_recording_it_would(
    client: TestClient,
    owner: User,
    db: Session,
    make: Callable[[Session, User], Car],
    on: dt.date,
    fees: int,
) -> None:
    car_id = make(db, owner).id
    before = results_of(client, car_id)
    price = 1_034_567
    sale = {"sale_date": on.isoformat(), "selling_fees_cents": fees}
    payoffs = client.get(f"/api/cars/{car_id}/payoffs", params={"date": on.isoformat()}).json()

    body = sale_at(client, car_id, price, date=on.isoformat(), selling_fees_cents=fees)

    without_payoff = results_after_a_sale(client, car_id, price, pay_off_loans=False, **sale)
    assert figures(body) == figures(without_payoff)
    assert body["break_even_cents"] == without_payoff["break_even_cents"]
    assert body["loan_payoff_cents"] == payoffs["total_cents"]
    if body["with_payoff"] is not None:
        with_payoff = results_after_a_sale(client, car_id, price, pay_off_loans=True, **sale)
        assert body["with_payoff"] == figures(with_payoff)
    elif payoffs["payoffs"]:
        # Empty although something is owed, so recording it is refused.
        refused = client.post(
            f"/api/cars/{car_id}/sale",
            json={"sale_price_cents": price, "pay_off_loans": True} | sale,
        )
        assert list(field_errors(refused)) == ["sale_date"]
    assert results_of(client, car_id) == before


def test_a_sale_cannot_pay_off_a_loan_after_today_or_before_it_started(
    client: TestClient, owner: User, db: Session
) -> None:
    car = two_loans(db, owner)
    later_loan = dt.date(2026, 4, 1)

    def on(date: dt.date) -> dict[str, Any]:
        return sale_at(client, car, 1_000_000, date=date.isoformat())

    assert on(TODAY)["with_payoff"] is not None
    assert on(TOMORROW)["with_payoff"] is None
    assert on(TOMORROW)["loan_payoff_cents"] > on(TODAY)["loan_payoff_cents"]
    assert on(later_loan)["with_payoff"] is not None
    assert on(later_loan - dt.timedelta(days=1))["with_payoff"] is None


def test_the_figures_of_the_issue(
    client: TestClient, owner: User, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A car bought for $5,000.00 and sold for $9,000.00 with its loan paid off."""
    today = dt.date(2026, 12, 30)
    monkeypatch.setattr(dates, "today", lambda: today)

    def car_with_a_cost_on(date: dt.date | None) -> Car:
        car = make_car(
            db,
            owner,
            Stage.LISTED,
            purchase_price_cents=500_000,
            purchase_date=dt.date(2026, 10, 5),
        )
        make_loan(
            db,
            owner,
            {car: 300_000},
            start_date=dt.date(2026, 10, 5),
            first_due_date=dt.date(2027, 1, 5),
            apr_basis_points=1_800,
            fees_cents=0,
        )
        if date is not None:
            make_expense(db, car, date=date, amount_cents=10_000)
        return car

    def sold_on(car: Car, date: str) -> tuple[int, int]:
        body = sale_at(client, car, 900_000, date=date)["with_payoff"]
        recorded = results_after_a_sale(client, car.id, 900_000, True, sale_date=date)
        assert body == figures(recorded)
        return body["profit_cents"], body["cash_left_cents"]

    assert sold_on(car_with_a_cost_on(today), "2026-12-30") == (377_277, 577_277)
    assert sold_on(car_with_a_cost_on(dt.date(2026, 12, 10)), "2026-12-01") == (381_567, 581_567)
    # The interest stops on the sale date, not today.
    assert sold_on(car_with_a_cost_on(None), "2026-12-01") == (391_567, 591_567)
    assert sold_on(car_with_a_cost_on(None), "2026-12-30") == (387_277, 587_277)


def test_today_and_no_fees_are_the_defaults(client: TestClient, owner: User, db: Session) -> None:
    car = everything(db, owner)

    assert sale_at(client, car, 1_000_000) == sale_at(
        client, car, 1_000_000, date=TODAY.isoformat(), selling_fees_cents=0
    )


@pytest.mark.parametrize(
    "date",
    [
        (PURCHASE_DATE - dt.timedelta(days=1)).isoformat(),
        "1999-12-31",
        "0026-06-01",
        "2027-06-16",
        "soon",
    ],
)
def test_a_date_the_sale_refuses_is_refused_the_same_way(
    client: TestClient, owner: User, db: Session, date: str
) -> None:
    car = one_loan(db, owner)

    response = client.get(
        f"/api/cars/{car.id}/sale-at", params={"price_cents": 1_000_000, "date": date}
    )

    sale = client.post(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_000_000, "sale_date": date}
    )
    message = field_errors(sale)["sale_date"]
    if date == "soon":
        # The same but for how Pydantic words a date read from an address.
        assert list(field_errors(response)) == ["date"]
    else:
        assert field_errors(response) == {"date": message}


@pytest.mark.parametrize("fees", [-1, MAX_INTEGER + 1, "12.50"])
def test_refused_selling_fees(client: TestClient, owner: User, db: Session, fees: Any) -> None:
    car = no_loan(db, owner)

    response = client.get(
        f"/api/cars/{car.id}/sale-at", params={"price_cents": 1, "selling_fees_cents": fees}
    )

    assert list(field_errors(response)) == ["selling_fees_cents"]


def shared_loan_cars(db: Session, owner: User, count: int, apr_basis_points: int) -> list[Car]:
    """Cars bought for $8,500.00 with no other cost, in one loan started yesterday without fees."""
    cars = [make_car(db, owner, Stage.LISTED) for _ in range(count)]
    make_loan(
        db,
        owner,
        dict.fromkeys(cars, 36_500),
        start_date=YESTERDAY,
        first_due_date=dt.date(2026, 7, 14),
        apr_basis_points=apr_basis_points,
        fees_cents=0,
    )
    return cars


# Each car of the loan in its order: payoff, break-even, (profit, cash left) without the payoff and
# with it. The table of the issue.
SHARED_LOANS = {
    "2 cars at 0.50%": (
        50,
        [
            (36_501, 850_001, (149_999, 963_499), (149_999, 963_499)),
            (36_501, 850_000, (150_000, 963_500), (149_999, 963_499)),
        ],
    ),
    "3 cars at 0.40%": (
        40,
        [
            (36_500, 850_001, (149_999, 963_499), (150_000, 963_500)),
            (36_500, 850_000, (150_000, 963_500), (150_000, 963_500)),
            (36_500, 850_000, (150_000, 963_500), (150_000, 963_500)),
        ],
    ),
}


@pytest.mark.parametrize(("apr", "expected"), SHARED_LOANS.values(), ids=SHARED_LOANS.keys())
def test_shared_loans_a_cent_apart(
    client: TestClient,
    owner: User,
    db: Session,
    apr: int,
    expected: list[tuple[int, int, tuple[int, int], tuple[int, int]]],
) -> None:
    cars = shared_loan_cars(db, owner, len(expected), apr)

    for car, (payoff, break_even, without_payoff, with_payoff) in zip(cars, expected, strict=True):
        body = sale_at(client, car, 1_000_000)

        assert body["loan_payoff_cents"] == payoff
        assert body["break_even_cents"] == break_even
        assert (body["profit_cents"], body["cash_left_cents"]) == without_payoff
        assert body["with_payoff"] is not None
        assert (
            body["with_payoff"]["profit_cents"],
            body["with_payoff"]["cash_left_cents"],
        ) == with_payoff
        assert sale_at(client, car, break_even)["profit_cents"] == 0
        assert figures(body) == figures(
            results_after_a_sale(client, car.id, 1_000_000, pay_off_loans=False)
        )
        assert body["with_payoff"] == figures(
            results_after_a_sale(client, car.id, 1_000_000, pay_off_loans=True)
        )


def test_asking_saves_nothing(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    car = everything(db, owner)
    add_offer(client, car)
    before = row_counts(db)
    queries.clear()

    sale_at(client, car, 1_000_000)
    sale_at(client, car, 1_000_000, date=YESTERDAY.isoformat(), selling_fees_cents=30_000)
    offers_of(client, car)

    assert [q for q in queries if q.split()[0] in ("INSERT", "UPDATE", "DELETE")] == []
    assert row_counts(db) == before
    db.expire_all()
    assert db.get_one(Car, car.id).stage == Stage.LISTED


@pytest.mark.parametrize(
    ("price", "error"),
    [
        (None, "Field required"),
        (-1, "Input should be greater than or equal to 0"),
        (MAX_INTEGER + 1, f"Input should be less than or equal to {MAX_INTEGER}"),
        ("12.50", "Input should be a valid integer, unable to parse string as an integer"),
    ],
)
def test_refused_prices(
    client: TestClient, owner: User, db: Session, price: Any, error: str
) -> None:
    car = no_loan(db, owner)
    params = {} if price is None else {"price_cents": price}

    response = client.get(f"/api/cars/{car.id}/sale-at", params=params)

    assert response.status_code == 422
    assert response.json()["detail"][0]["msg"] == error
    assert sale_at(client, car, MAX_INTEGER)["price_cents"] == MAX_INTEGER


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_a_car_not_bought_is_refused(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)
    db.add(Offer(car_id=car.id, amount_cents=100_000, date=PURCHASE_DATE))
    db.commit()
    offer_id = db.scalar(select(Offer.id))
    message = f"A car in {stage} has no offers or results, because it was not bought."

    for response in [
        client.get(f"/api/cars/{car.id}/sale-at", params={"price_cents": 1}),
        client.get(f"/api/cars/{car.id}/offers"),
        client.post(f"/api/cars/{car.id}/offers", json={"amount_cents": 1}),
        client.put(f"/api/offers/{offer_id}", json={"amount_cents": 1}),
        client.delete(f"/api/offers/{offer_id}"),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": message}
    assert saved_offers(db) == 1


# Offers


def test_only_an_amount(client: TestClient, owner: User, db: Session) -> None:
    car = no_loan(db, owner)

    offer = add_offer(client, car, amount_cents=1_000_000)

    at = sale_at(client, car, 1_000_000)
    assert offer == {
        "id": offer["id"],
        "amount_cents": 1_000_000,
        "date": TODAY.isoformat(),
        "buyer_name": None,
        "phone": None,
        "note": None,
        **figures(at),
        "with_payoff": None,
    }
    assert offers_of(client, car) == {
        "break_even_cents": at["break_even_cents"],
        "offers": [offer],
    }


def test_every_field(client: TestClient, owner: User, db: Session) -> None:
    car = no_loan(db, owner)

    offer = add_offer(
        client,
        car,
        amount_cents=1_100_000,
        date="2026-06-01",
        buyer_name=f"  {BUYER} ",
        phone=f" {PHONE}  ",
        note=" Cash, can pick up Saturday ",
    )

    assert (offer["date"], offer["buyer_name"], offer["phone"], offer["note"]) == (
        "2026-06-01",
        BUYER,
        PHONE,
        "Cash, can pick up Saturday",
    )


def test_each_offer_has_the_figures_of_a_sale_at_its_amount(
    client: TestClient, owner: User, db: Session
) -> None:
    car = everything(db, owner)
    for amount in [1, 850_000, 1_000_000, MAX_INTEGER]:
        add_offer(client, car, amount_cents=amount)

    body = offers_of(client, car)

    assert body["break_even_cents"] == results_of(client, car.id)["break_even_cents"]
    for offer in body["offers"]:
        at = sale_at(client, car, offer["amount_cents"])
        assert figures(offer) == figures(at)
        assert offer["with_payoff"] == at["with_payoff"] is not None


def test_the_order_with_equal_amounts_and_dates(
    client: TestClient, owner: User, db: Session
) -> None:
    car = no_loan(db, owner)
    first = add_offer(client, car, amount_cents=900_000, date="2026-06-01", note="first")
    add_offer(client, car, amount_cents=950_000, date="2026-05-01", note="highest")
    add_offer(client, car, amount_cents=900_000, date="2026-06-10", note="later")
    add_offer(client, car, amount_cents=900_000, date="2026-06-10", note="added last")
    add_offer(client, car, amount_cents=899_999, date=TODAY.isoformat(), note="lowest")

    notes = [offer["note"] for offer in offers_of(client, car)["offers"]]

    assert notes == ["highest", "added last", "later", "first", "lowest"]
    # Changing an offer does not make it the one added last.
    client.put(
        f"/api/offers/{first['id']}",
        json={"amount_cents": 900_000, "date": "2026-06-10", "note": "first"},
    )
    notes = [offer["note"] for offer in offers_of(client, car)["offers"]]
    assert notes == ["highest", "added last", "later", "first", "lowest"]


def test_changing_deleting_and_adding_back(client: TestClient, owner: User, db: Session) -> None:
    car = one_loan(db, owner)
    offer = add_offer(client, car, buyer_name=BUYER, phone=PHONE, note="Wants the tires")

    changed = client.put(
        f"/api/offers/{offer['id']}",
        json={"amount_cents": 925_000, "date": "2026-06-14", "buyer_name": BUYER},
    )

    assert changed.status_code == 200
    at = sale_at(client, car, 925_000)
    assert changed.json() == {
        "id": offer["id"],
        "amount_cents": 925_000,
        "date": "2026-06-14",
        "buyer_name": BUYER,
        # Left out, so removed: a PUT replaces the whole offer.
        "phone": None,
        "note": None,
        **figures(at),
        "with_payoff": at["with_payoff"],
    }
    assert offers_of(client, car)["offers"] == [changed.json()]

    deleted = client.delete(f"/api/offers/{offer['id']}")

    assert deleted.status_code == 200
    assert deleted.json() == changed.json()
    assert offers_of(client, car)["offers"] == []
    assert saved_offers(db) == 0
    assert client.delete(f"/api/offers/{offer['id']}").status_code == 404
    assert client.put(f"/api/offers/{offer['id']}", json={"amount_cents": 1}).status_code == 404

    fields = ("amount_cents", "date", "buyer_name", "phone", "note")
    back = add_offer(client, car, **{key: deleted.json()[key] for key in fields})

    assert back == deleted.json() | {"id": back["id"]}
    assert back["id"] != offer["id"]


def test_a_sold_car_keeps_its_offers(client: TestClient, owner: User, db: Session) -> None:
    car = one_loan(db, owner)
    offer = add_offer(client, car, buyer_name=BUYER, phone=PHONE)
    add_offer(client, car, amount_cents=950_000)
    with_figures = offers_of(client, car)
    sold = client.post(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 950_000, "pay_off_loans": True}
    )
    assert sold.status_code == 200

    body = offers_of(client, car)

    empty = dict.fromkeys(FIGURES) | {"with_payoff": None}
    assert body == {
        "break_even_cents": None,
        "offers": [entry | empty for entry in with_figures["offers"]],
    }
    for response in [
        client.post(f"/api/cars/{car.id}/offers", json={"amount_cents": 1}),
        client.get(f"/api/cars/{car.id}/sale-at", params={"price_cents": 1}),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": "The car is already sold."}

    # Corrected, such as to remove the phone number, and deleted.
    corrected = client.put(
        f"/api/offers/{offer['id']}", json={"amount_cents": 900_000, "buyer_name": BUYER}
    )
    assert corrected.status_code == 200
    assert corrected.json()["phone"] is None
    assert corrected.json()["profit_cents"] is None
    deleted = client.delete(f"/api/offers/{offer['id']}")
    assert deleted.status_code == 200
    assert deleted.json() == corrected.json()
    assert [o["amount_cents"] for o in offers_of(client, car)["offers"]] == [950_000]

    # Undoing the sale brings the figures back.
    assert client.delete(f"/api/cars/{car.id}/sale").status_code == 200
    back = offers_of(client, car)
    assert back["break_even_cents"] == results_of(client, car.id)["break_even_cents"]
    assert figures(back["offers"][0]) == figures(sale_at(client, car, 950_000))
    assert back["offers"][0]["with_payoff"] is not None


def test_an_undone_win_keeps_the_offers_out_of_sight(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    offer = add_offer(client, car, buyer_name=BUYER)
    add_offer(client, car)
    message = "A car in bidding has no offers or results, because it was not bought."

    assert client.delete(f"/api/cars/{car.id}/purchase").status_code == 200

    for response in [
        client.get(f"/api/cars/{car.id}/offers"),
        client.get(f"/api/cars/{car.id}/sale-at", params={"price_cents": 1}),
        client.post(f"/api/cars/{car.id}/offers", json={"amount_cents": 1}),
        client.put(f"/api/offers/{offer['id']}", json={"amount_cents": 1}),
        client.delete(f"/api/offers/{offer['id']}"),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": message}
    assert saved_offers(db) == 2
    assert client.get(f"/api/cars/{car.id}/deletion").json()["offers"] == 2

    moved = client.post(
        f"/api/cars/{car.id}/stage", json={"stage": "bought", "purchase_price_cents": 800_000}
    )
    assert moved.status_code == 200
    body = offers_of(client, car)
    # The same amount and date: the one added last first.
    assert [o["buyer_name"] for o in body["offers"]] == [None, BUYER]
    assert body["break_even_cents"] == 800_000


def test_an_offer_is_only_a_note(client: TestClient, owner: User, db: Session) -> None:
    car = everything(db, owner)
    other = make_car(db, owner, Stage.SOLD)
    pages = [
        f"/api/cars/{car.id}",
        f"/api/cars/{car.id}/results",
        f"/api/cars/{car.id}/payoffs",
        f"/api/cars/{other.id}/results",
        "/api/cars",
        "/api/summary",
        "/api/reports",
        "/api/dealer-count",
    ]
    before = {page: client.get(page).json() for page in pages}

    offer = add_offer(client, car, amount_cents=2_000_000, buyer_name=BUYER, phone=PHONE)
    client.put(f"/api/offers/{offer['id']}", json={"amount_cents": 2_100_000})
    add_offer(client, car, amount_cents=1)

    assert {page: client.get(page).json() for page in pages} == before


# Refused


@pytest.mark.parametrize(
    ("body", "errors"),
    [
        ({}, {"amount_cents": "Field required"}),
        ({"amount_cents": 0}, {"amount_cents": "Input should be greater than or equal to 1"}),
        ({"amount_cents": -100}, {"amount_cents": "Input should be greater than or equal to 1"}),
        (
            {"amount_cents": MAX_INTEGER + 1},
            {"amount_cents": f"Input should be less than or equal to {MAX_INTEGER}"},
        ),
        ({"amount_cents": None}, {"amount_cents": "Input should be a valid integer"}),
        ({"amount_cents": 1, "date": TOMORROW.isoformat()}, {"date": "Must not be after today"}),
        ({"amount_cents": 1, "date": "0026-06-01"}, {"date": "Must be in 2000 or later"}),
        ({"amount_cents": 1, "buyer_name": "x" * 101}, {"buyer_name": "At most 100 characters"}),
        ({"amount_cents": 1, "phone": "5" * 41}, {"phone": "At most 40 characters"}),
        ({"amount_cents": 1, "note": "x" * 501}, {"note": "At most 500 characters"}),
        ({"amount_cents": 1, "accepted": True}, {"accepted": "Extra inputs are not permitted"}),
    ],
)
def test_refused_bodies(
    client: TestClient, owner: User, db: Session, body: dict[str, Any], errors: dict[str, str]
) -> None:
    car = no_loan(db, owner)
    offer = add_offer(client, car)

    for response in [
        client.post(f"/api/cars/{car.id}/offers", json=body),
        client.put(f"/api/offers/{offer['id']}", json=body),
    ]:
        assert field_errors(response) == errors
    assert offers_of(client, car)["offers"] == [offer]


def test_the_limits(client: TestClient, owner: User, db: Session) -> None:
    car = no_loan(db, owner)

    offer = add_offer(
        client,
        car,
        amount_cents=MAX_INTEGER,
        date="2000-01-01",
        buyer_name=f" {'n' * 100} ",
        phone=f"  {'5' * 40}  ",
        note=f" {'x' * 500} ",
    )
    smallest = add_offer(
        client, car, amount_cents=1, date=TODAY.isoformat(), buyer_name="  ", phone="", note=" "
    )

    assert (offer["amount_cents"], offer["date"]) == (MAX_INTEGER, "2000-01-01")
    assert (offer["buyer_name"], offer["phone"], offer["note"]) == ("n" * 100, "5" * 40, "x" * 500)
    # Blank means none.
    assert (smallest["buyer_name"], smallest["phone"], smallest["note"]) == (None, None, None)
    assert smallest["amount_cents"] == 1


@pytest.mark.parametrize(
    "fields",
    [
        {"amount_cents": 0},
        {"amount_cents": -1},
        {"buyer_name": "x" * 101},
        {"buyer_name": ""},
        {"phone": "5" * 41},
        {"phone": ""},
        {"note": "x" * 501},
        {"note": ""},
    ],
)
def test_the_database_refuses_bad_rows(db: Session, owner: User, fields: dict[str, Any]) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    db.add(Offer(car_id=car.id, **({"amount_cents": 1, "date": TODAY} | fields)))

    with pytest.raises(IntegrityError):
        db.commit()


def test_the_database_takes_the_limits(db: Session, owner: User) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    db.add(
        Offer(
            car_id=car.id,
            amount_cents=1,
            date=TODAY,
            buyer_name="n" * 100,
            phone="5" * 40,
            note="x" * 500,
        )
    )
    db.commit()


# Privacy


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/cars/1/sale-at?price_cents=1"),
        ("GET", "/api/cars/1/offers"),
        ("POST", "/api/cars/1/offers"),
        ("PUT", "/api/offers/1"),
        ("DELETE", "/api/offers/1"),
    ],
)
def test_offers_need_a_login(client: TestClient, method: str, path: str) -> None:
    assert client.request(method, path, json={"amount_cents": 1}).status_code == 401


def test_another_users_car_and_offers_are_out_of_reach(
    client: TestClient, owner: User, db: Session
) -> None:
    theirs = make_car(db, make_user(db), Stage.LISTED)
    db.add(Offer(car_id=theirs.id, amount_cents=900_000, date=TODAY, buyer_name="Casey Sample"))
    db.commit()
    offer_id = db.scalar(select(Offer.id))
    body = {"amount_cents": 1, "buyer_name": BUYER}

    for response in [
        client.get(f"/api/cars/{theirs.id}/sale-at", params={"price_cents": 1}),
        client.get(f"/api/cars/{theirs.id}/offers"),
        client.post(f"/api/cars/{theirs.id}/offers", json=body),
        client.put(f"/api/offers/{offer_id}", json=body),
        client.delete(f"/api/offers/{offer_id}"),
    ]:
        assert response.status_code == 404
        assert response.json() == {"detail": "Not found"}
    db.expire_all()
    assert db.scalars(select(Offer.buyer_name)).all() == ["Casey Sample"]
    assert saved_offers(db) == 1


def test_names_and_phone_numbers_stay_out_of_errors_and_logs(
    client: TestClient, owner: User, db: Session, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    car = no_loan(db, owner)
    sold = make_car(db, owner, Stage.SOLD)
    offer = add_offer(client, car)
    name, phone = f"{BUYER} {'n' * 100}", f"{PHONE} {'5' * 40}"
    bodies = [
        {"amount_cents": 1, "buyer_name": name, "phone": phone},
        {"amount_cents": 0, "buyer_name": BUYER, "phone": PHONE},
        {"amount_cents": 1, "buyer_name": BUYER, "phone": PHONE, "date": "0026-01-01"},
        {"amount_cents": 1, "buyer_name": BUYER, "phone": PHONE, "notes": PHONE},
        {"amount_cents": 1, "buyer_name": 12, "phone": ["+1 305 555 0199"]},
    ]

    responses = []
    for body in bodies:
        responses += [
            client.post(f"/api/cars/{car.id}/offers", json=body),
            client.put(f"/api/offers/{offer['id']}", json=body),
        ]
    responses += [
        client.post(f"/api/cars/{sold.id}/offers", json=bodies[1] | {"amount_cents": 1}),
        client.put("/api/offers/999999", json=bodies[1] | {"amount_cents": 1}),
        client.post(
            f"/api/cars/{car.id}/offers",
            content=f'{{"amount_cents": 1, "buyer_name": "{BUYER}", "phone": "{PHONE}"',
            headers={"Content-Type": "application/json"},
        ),
    ]

    assert [response.status_code for response in responses] == [422] * 10 + [409, 404, 422]
    secrets = [BUYER, PHONE, "Example", "555-0142", "555 0199"]
    for response in responses:
        for secret in secrets:
            assert secret not in response.text
    for secret in secrets:
        assert secret not in caplog.text
    assert offers_of(client, car)["offers"] == [offer]


# Deleting the car, and the export


def test_deleting_the_car_deletes_its_offers(client: TestClient, owner: User, db: Session) -> None:
    car = no_loan(db, owner)
    kept = no_loan(db, owner)
    for amount in [800_000, 900_000, 1_000_000]:
        add_offer(client, car, amount_cents=amount)
    add_offer(client, kept)

    preview = client.get(f"/api/cars/{car.id}/deletion")
    assert preview.json() == {
        "expenses": 2,
        "stage_changes": 1,
        "paperwork_items": 0,
        "offers": 3,
        "notes": 0,
        "files": 0,
        "refusal": None,
    }
    assert client.get(f"/api/cars/{kept.id}/deletion").json()["offers"] == 1

    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    db.expire_all()
    assert db.scalars(select(Offer.car_id)).all() == [kept.id]


def test_the_export_holds_only_the_users_own_offers(
    client: TestClient, owner: User, db: Session
) -> None:
    theirs = make_car(db, make_user(db), Stage.LISTED)
    db.add(Offer(car_id=theirs.id, amount_cents=777_777, date=TODAY, buyer_name="Casey Sample"))
    db.commit()
    car = make_car(db, owner, Stage.SOLD)
    db.add(
        Offer(
            car_id=car.id,
            amount_cents=1_200_000,
            date=dt.date(2026, 5, 10),
            buyer_name=BUYER,
            phone=PHONE,
            note="Asked for the service records",
        )
    )
    db.commit()
    row = db.scalars(select(Offer).where(Offer.car_id == car.id)).one()

    response = client.get("/api/export/data.json")

    assert json.loads(response.content)["offers"] == [
        {
            "id": row.id,
            "car_id": car.id,
            "amount_cents": 1_200_000,
            "date": "2026-05-10",
            "buyer_name": BUYER,
            "phone": PHONE,
            "note": "Asked for the service records",
            "created_at": row.created_at.isoformat(),
            "updated_at": row.updated_at.isoformat(),
        }
    ]
    assert "Casey Sample" not in response.text
    for name in ["cars.csv", "overhead.csv", "transactions.csv"]:
        csv = client.get(f"/api/export/{name}", params={"year": 2026})
        assert csv.status_code == 200
        assert BUYER not in csv.text
        assert PHONE not in csv.text
        assert "12000.00" not in csv.text


# Queries


def test_queries_do_not_grow_with_the_offers(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    car = everything(db, owner)
    add_offer(client, car)
    queries.clear()
    offers_of(client, car)
    few = len(queries)

    for number in range(30):
        add_offer(client, car, amount_cents=500_000 + number, buyer_name=f"Buyer {number}")
    queries.clear()
    body = offers_of(client, car)

    assert len(body["offers"]) == 31
    assert all(offer["with_payoff"] is not None for offer in body["offers"])
    assert len(queries) == few


def test_queries_of_a_sale_do_not_grow_with_the_expenses_or_payments(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    car = everything(db, owner)
    asked = {"date": YESTERDAY.isoformat(), "selling_fees_cents": 30_000}
    queries.clear()
    sale_at(client, car, 1_000_000, **asked)
    few = len(queries)

    loan = db.scalars(select(Loan)).first()
    assert loan is not None
    for number in range(30):
        day = dt.date(2026, 5, 1) + dt.timedelta(days=number * 2)
        make_expense(db, car, date=day, category=list(ExpenseCategory)[number % 14])
        make_loan_payment(db, loan, date=min(day, TODAY), amount_cents=1_000 + number)
    queries.clear()
    body = sale_at(client, car, 1_000_000, **asked)

    assert body["with_payoff"] is not None
    assert len(queries) == few


def test_a_failed_save_keeps_names_and_phone_numbers_out_of_the_log(
    client: TestClient, owner: User, db: Session, caplog: pytest.LogCaptureFixture
) -> None:
    """A database error while saving an offer is logged without the values that were sent."""
    caplog.set_level(logging.DEBUG)
    car = no_loan(db, owner)

    def to_a_missing_table(*args: Any, **kwargs: Any) -> tuple[str, Any]:
        statement, parameters = args[2], args[3]
        return statement.replace("INSERT INTO offers ", "INSERT INTO no_such_table "), parameters

    event.listen(get_engine(), "before_cursor_execute", to_a_missing_table, retval=True)
    try:
        with pytest.raises(ProgrammingError) as failed:
            client.post(
                f"/api/cars/{car.id}/offers",
                json={"amount_cents": 1, "buyer_name": BUYER, "phone": PHONE},
            )
        # The same request again, as the browser sees it.
        answer = TestClient(
            client.app,
            base_url=str(client.base_url),
            headers=client.headers,
            cookies=client.cookies,
            raise_server_exceptions=False,
        ).post(
            f"/api/cars/{car.id}/offers",
            json={"amount_cents": 1, "buyer_name": BUYER, "phone": PHONE},
        )
    finally:
        event.remove(get_engine(), "before_cursor_execute", to_a_missing_table)
    # As uvicorn logs an error it did not expect, with the whole traceback.
    logging.getLogger("uvicorn.error").error("Exception in ASGI application", exc_info=failed.value)

    assert 'relation "no_such_table" does not exist' in caplog.text
    assert answer.status_code == 500
    for secret in [BUYER, PHONE, "Example", "555-0142"]:
        assert secret not in answer.text
        assert secret not in str(failed.value)
        assert secret not in caplog.text
    assert saved_offers(db) == 0
