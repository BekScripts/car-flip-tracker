"""Two changes to the same car at the same moment. The car is locked first, so the second request
waits and gets the answer it would get a second later: one wins, and the car is always whole.
"""

import datetime as dt
import logging
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import cars, dates
from app.db import get_sessionmaker
from app.main import app
from app.models import Car, Expense, ExpenseCategory, LoanPayment, Stage, StageChange, User
from tests.conftest import ORIGIN
from tests.factories import make_car, make_expense, make_loan, make_loan_payment, make_user

TODAY = dt.date(2026, 6, 15)
LISTED_DATE = dt.date(2026, 4, 1)
# Each pair is sent this many times, as one try does not always hit the same moment.
TRIES = 20
BUYER = "Rosalind Quennell-Tavistock"

ALREADY_SOLD = "The car is already sold. Edit the sale."
SOLD_BEFORE_UNDO_WIN = "This car is sold. Undo the sale first, then the win."
NOT_BOUGHT = "A car in bidding cannot be sold, because it was not bought."
SOLD_BEFORE_MOVE = "Undo the sale to move a sold car back to listed."
NOT_SOLD = "The car is not sold."

Request = Callable[[TestClient], Response]


@pytest.fixture(autouse=True)
def today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


@pytest.fixture
def racer(client: TestClient, owner: User) -> Iterator[TestClient]:
    """The owner's client, answering 500 instead of raising, so a failed request is seen."""
    with TestClient(
        app,
        base_url=ORIGIN,
        headers={"Origin": ORIGIN},
        cookies=client.cookies,
        raise_server_exceptions=False,
    ) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def no_buyer_in_logs(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> Iterator[None]:
    """The buyer's name is in no log and nothing printed."""
    caplog.set_level(logging.DEBUG)
    yield
    out, err = capfd.readouterr()
    assert BUYER not in caplog.text + out + err


def at_once(client: TestClient, first: Request, second: Request) -> tuple[Response, Response]:
    """Send both requests at the same moment. Neither fails, and a refusal never names the buyer."""
    start = threading.Barrier(2)

    def send(request: Request) -> Response:
        start.wait()
        return request(client)

    with ThreadPoolExecutor(2) as pool:
        futures = [pool.submit(send, first), pool.submit(send, second)]
        # Two requests waiting for each other would hang here, or answer 500 once PostgreSQL
        # breaks the deadlock.
        a, b = (future.result(timeout=30) for future in futures)
    for response in (a, b):
        assert response.status_code != 500
        if response.is_error:
            assert BUYER not in response.text
    return a, b


def outcome(response: Response) -> tuple[int, str | None]:
    """The status, with the message of a refusal."""
    if response.status_code == 409:
        return 409, response.json()["detail"]
    return response.status_code, None


def whole(db: Session, car: Car) -> Car:
    """The car as saved. It has what its stage needs and nothing out of place, such as a sale price
    or a buyer while not sold, and its last stage change is to its stage."""
    db.expire_all()
    saved = db.get_one(Car, car.id)
    assert cars.field_problems(saved) == {}
    assert max(saved.stage_changes, key=lambda change: change.id).stage == saved.stage
    return saved


def stage_changes(db: Session, car: Car) -> int:
    return db.scalar(select(func.count()).where(StageChange.car_id == car.id)) or 0


def sale(car: Car, **fields: object) -> Request:
    body = {"sale_price_cents": 1_250_000, "buyer_name": BUYER} | fields
    return lambda client: client.post(f"/api/cars/{car.id}/sale", json=body)


def change_sale(car: Car, **fields: object) -> Request:
    return lambda client: client.patch(f"/api/cars/{car.id}/sale", json=fields)


def undo_sale(car: Car) -> Request:
    return lambda client: client.delete(f"/api/cars/{car.id}/sale")


def undo_win(car: Car) -> Request:
    return lambda client: client.delete(f"/api/cars/{car.id}/purchase")


def move(car: Car, stage: str, **fields: object) -> Request:
    return lambda client: client.post(f"/api/cars/{car.id}/stage", json={"stage": stage} | fields)


def edit(car: Car, **fields: object) -> Request:
    return lambda client: client.patch(f"/api/cars/{car.id}", json=fields)


def delete(car: Car) -> Request:
    return lambda client: client.delete(f"/api/cars/{car.id}")


# The cases measured in the issue


def test_sale_and_undoing_the_win(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.BOUGHT)

        sold, undone = map(outcome, at_once(racer, sale(car), undo_win(car)))

        car = whole(db, car)
        if car.stage == Stage.SOLD:
            assert (sold, undone) == ((200, None), (409, SOLD_BEFORE_UNDO_WIN))
            assert car.buyer_name == BUYER
        else:
            assert (sold, undone) == ((409, NOT_BOUGHT), (200, None))
            assert car.stage == Stage.BIDDING
            assert car.buyer_name is None
        assert stage_changes(db, car) == 2


def test_sale_twice_with_fees_and_payoffs_is_recorded_once(
    racer: TestClient, owner: User, db: Session
) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.LISTED, listed_date=LISTED_DATE)
        floor_plan = make_loan(db, owner, {car: 500_000})
        make_loan_payment(db, floor_plan, date=dt.date(2026, 4, 3), amount_cents=100_000)
        credit_union = make_loan(db, owner, {car: 200_000}, lender="Sunbelt Credit Union")
        twice = sale(car, selling_fees_cents=45_000, pay_off_loans=True)

        responses = at_once(racer, twice, twice)

        assert sorted(map(outcome, responses)) == [(200, None), (409, ALREADY_SOLD)]
        car = whole(db, car)
        assert car.stage == Stage.SOLD
        assert car.buyer_name == BUYER
        assert stage_changes(db, car) == 2
        fees = db.scalars(
            select(Expense.amount_cents).where(
                Expense.car_id == car.id, Expense.category == ExpenseCategory.SELLING_FEES
            )
        ).all()
        assert fees == [45_000]
        payoffs = db.scalars(
            select(LoanPayment.loan_id)
            .where(LoanPayment.car_id == car.id, LoanPayment.sale_stage_change_id.is_not(None))
            .order_by(LoanPayment.loan_id)
        ).all()
        assert payoffs == [floor_plan.id, credit_union.id]


def test_sale_and_moving_to_listed(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.BOUGHT)

        sold, listed = map(outcome, at_once(racer, sale(car), move(car, Stage.LISTED)))

        car = whole(db, car)
        # Sold either way, because a listed car can be sold, as one request after the other.
        assert sold == (200, None)
        assert car.stage == Stage.SOLD
        assert car.buyer_name == BUYER
        if listed == (200, None):
            assert car.listed_date == TODAY
            assert stage_changes(db, car) == 3
        else:
            assert listed == (409, SOLD_BEFORE_MOVE)
            assert car.listed_date is None
            assert stage_changes(db, car) == 2


# The other routes that change a car's stage, purchase or sale


def test_winning_twice(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner)
        win = move(car, Stage.BOUGHT, purchase_price_cents=850_000)

        responses = at_once(racer, win, win)

        assert sorted(map(outcome, responses)) == [
            (200, None),
            (409, "The car is already in bought."),
        ]
        car = whole(db, car)
        assert car.stage == Stage.BOUGHT
        assert stage_changes(db, car) == 2


def test_undoing_the_sale_twice(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.LISTED, listed_date=LISTED_DATE)
        make_loan(db, owner, {car: 500_000})
        assert sale(car, pay_off_loans=True)(racer).status_code == 200

        responses = at_once(racer, undo_sale(car), undo_sale(car))

        assert sorted(map(outcome, responses)) == [(200, None), (409, NOT_SOLD)]
        (undone,) = (response for response in responses if response.status_code == 200)
        assert len(undone.json()["deleted_payoffs"]) == 1
        car = whole(db, car)
        assert car.stage == Stage.LISTED
        assert car.buyer_name is None
        assert stage_changes(db, car) == 3
        assert db.scalar(select(func.count()).select_from(LoanPayment)) == 0


def test_changing_and_undoing_the_sale(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.LISTED, listed_date=LISTED_DATE)
        assert sale(car)(racer).status_code == 200

        changed, undone = map(
            outcome, at_once(racer, change_sale(car, buyer_name=f"{BUYER} Jr"), undo_sale(car))
        )

        # Undone either way, and the change is refused only when it comes second.
        assert undone == (200, None)
        assert changed in [(200, None), (409, NOT_SOLD)]
        car = whole(db, car)
        assert car.stage == Stage.LISTED
        assert car.buyer_name is None


def test_editing_the_purchase_and_undoing_the_win(
    racer: TestClient, owner: User, db: Session
) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.REPAIR)

        edited, undone = at_once(racer, edit(car, purchase_price_cents=900_000), undo_win(car))

        # Undone either way. A car back in bidding has no purchase price to edit.
        assert undone.status_code == 200
        assert edited.status_code in [200, 422]
        car = whole(db, car)
        assert car.stage == Stage.BIDDING
        assert car.purchase_price_cents is None


def test_deleting_twice(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        car = make_car(db, owner, Stage.REPAIR)
        make_expense(db, car)

        responses = at_once(racer, delete(car), delete(car))

        assert sorted(response.status_code for response in responses) == [204, 404]
        assert db.scalar(select(func.count()).select_from(Car)) == 0
        assert db.scalar(select(func.count()).select_from(Expense)) == 0


# Locking keeps the rest as it was


def test_another_users_car_is_still_not_found(racer: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, make_user(db), Stage.LISTED, listed_date=LISTED_DATE)

    for request in [
        sale(car),
        change_sale(car, buyer_name=BUYER),
        undo_sale(car),
        undo_win(car),
        move(car, Stage.REPAIR),
        edit(car, damage_notes="Mine now"),
        delete(car),
    ]:
        assert request(racer).status_code == 404
    car = whole(db, car)
    assert car.stage == Stage.LISTED


def test_reading_does_not_wait_for_a_change(racer: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED, listed_date=LISTED_DATE)

    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        # A change in progress holds the car.
        other.scalar(select(Car).where(Car.id == car.id).with_for_update())
        try:
            for path in ["", "/deletion", "/payoffs", "/results"]:
                response = pool.submit(racer.get, f"/api/cars/{car.id}{path}").result(timeout=10)
                assert response.status_code == 200
        finally:
            other.rollback()
