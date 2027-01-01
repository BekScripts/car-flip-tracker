"""Adding something to a car or a loan, or changing it, while the car or loan is deleted. The car or
loan is locked first, so the request is saved before the delete, or answers as for one that is not
there. Never a 500, and nothing is left behind.
"""

import datetime as dt
import logging
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import Select, func, select, text
from sqlalchemy import delete as delete_rows
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app import dates
from app.api.ownership import lock_child_or_404, lock_owned
from app.db import get_sessionmaker
from app.main import app
from app.models import (
    AlertSnooze,
    BidEstimate,
    Car,
    CarNote,
    Expense,
    Loan,
    LoanPayment,
    LoanShare,
    Offer,
    PaperworkItem,
    Stage,
    StageChange,
    User,
)
from tests.conftest import ORIGIN, field_errors
from tests.factories import make_car, make_expense, make_loan, make_loan_payment, make_user

TODAY = dt.date(2026, 6, 15)
LISTED_DATE = dt.date(2026, 6, 1)
# Each pair is sent this many times, as one try does not always hit the same moment.
TRIES = 25

BUYER = "Rosalind Quennell-Tavistock"
PHONE = "850-555-0142"
NOTE = "Smells of wintergreen"
PRIVATE = (BUYER, PHONE, NOTE)

OFFER = {"amount_cents": 1_100_000, "buyer_name": BUYER, "phone": PHONE, "note": NOTE}
EXPENSE = {"category": "parts", "description": NOTE, "vendor": BUYER, "amount_cents": 12_345}
ESTIMATES = {
    "expected_sale_price_cents": 1_300_000,
    "repairs_cents": 90_000,
    "shipping_cents": 40_000,
    "selling_costs_cents": 20_000,
    "other_costs_cents": 0,
    "auction_fee_basis_points": 1_000,
    "auction_fee_fixed_cents": 10_000,
    "target_profit_cents": 150_000,
    "target_profit_basis_points": None,
}
SNOOZED_UNTIL = "2026-06-20"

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
def nothing_private_in_logs(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> Iterator[None]:
    """Names, phone numbers and notes are in no log and nothing printed."""
    caplog.set_level(logging.DEBUG)
    yield
    out, err = capfd.readouterr()
    assert not [private for private in PRIVATE if private in caplog.text + out + err]


def call(method: str, path: str, body: dict[str, Any] | None = None) -> Request:
    return lambda client: client.request(method, f"/api{path}", json=body)


def at_once(client: TestClient, *requests: Request) -> list[Response]:
    """Send the requests at the same moment. None fails, and no error names what was typed."""
    start = threading.Barrier(len(requests))

    def send(request: Request) -> Response:
        start.wait()
        return request(client)

    with ThreadPoolExecutor(len(requests)) as pool:
        futures = [pool.submit(send, request) for request in requests]
        # Requests waiting for each other would hang here, or answer 500 once PostgreSQL breaks
        # the deadlock.
        responses = [future.result(timeout=30) for future in futures]
    for response in responses:
        check_answer(response)
    return responses


def check_answer(response: Response) -> None:
    assert response.status_code != 500
    if response.is_error:
        assert not [private for private in PRIVATE if private in response.text]


def count(db: Session, query: Select[tuple[int]]) -> int:
    return db.execute(query).scalar_one()


def left_behind(target: Car | Loan) -> dict[str, int]:
    """How many rows still belong to the car or loan, or are it, by table."""
    if isinstance(target, Car):
        children = [
            AlertSnooze,
            BidEstimate,
            CarNote,
            Expense,
            LoanPayment,
            LoanShare,
            Offer,
            PaperworkItem,
            StageChange,
        ]
        owned = {model: model.car_id == target.id for model in children}
    else:
        owned = {
            model: model.loan_id == target.id for model in (AlertSnooze, LoanPayment, LoanShare)
        }
    owned[type(target)] = type(target).id == target.id
    with get_sessionmaker()() as db:
        counts = {
            model.__tablename__: count(db, select(func.count()).select_from(model).where(mine))
            for model, mine in owned.items()
        }
    return {table: rows for table, rows in counts.items() if rows}


# Each route, with something to change where it changes something


@dataclass(frozen=True)
class Race:
    """A request, and the car or loan that is deleted at the same moment."""

    request: Request
    target: Car | Loan


Setup = Callable[[TestClient, Session, User], Race]


def bought(db: Session, owner: User) -> Car:
    """With the alert that its title is missing."""
    return make_car(db, owner, Stage.REPAIR)


def add_expense(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(call("POST", f"/cars/{car.id}/expenses", EXPENSE), car)


def change_expense(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    expense = make_expense(db, car)
    return Race(call("PATCH", f"/expenses/{expense.id}", EXPENSE), car)


def delete_expense(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    expense = make_expense(db, car)
    return Race(call("DELETE", f"/expenses/{expense.id}"), car)


def saved_offer(db: Session, car: Car) -> Offer:
    offer = Offer(car_id=car.id, amount_cents=1_000_000, date=TODAY, buyer_name=BUYER)
    db.add(offer)
    db.commit()
    return offer


def add_offer(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(call("POST", f"/cars/{car.id}/offers", OFFER), car)


def change_offer(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(call("PUT", f"/offers/{saved_offer(db, car).id}", OFFER), car)


def delete_offer(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(call("DELETE", f"/offers/{saved_offer(db, car).id}"), car)


def saved_note(db: Session, car: Car) -> CarNote:
    note = CarNote(car_id=car.id, key=uuid.uuid4(), body=BUYER)
    db.add(note)
    db.commit()
    return note


def add_note(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    body = {"key": str(uuid.uuid4()), "body": NOTE}
    return Race(call("POST", f"/cars/{car.id}/notes", body), car)


def change_note(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    note = saved_note(db, car)
    body = {"body": NOTE, "updated_at": note.updated_at.isoformat()}
    return Race(call("PUT", f"/cars/{car.id}/notes/{note.id}", body), car)


def delete_note(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    note = saved_note(db, car)
    path = f"/cars/{car.id}/notes/{note.id}"
    return Race(lambda client: client.delete(f"/api{path}", params=as_sent(note)), car)


def as_sent(note: CarNote) -> dict[str, str]:
    return {"updated_at": note.updated_at.isoformat()}


def saved_item(db: Session, car: Car, **fields: Any) -> PaperworkItem:
    item = PaperworkItem(car_id=car.id, date=TODAY, note=NOTE, **fields)
    db.add(item)
    db.commit()
    return item


def tick_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    path = f"/cars/{car.id}/paperwork/title_received"
    return Race(call("PUT", path, {"state": "done", "note": NOTE}), car)


def change_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    saved_item(db, car, item="title_received")
    path = f"/cars/{car.id}/paperwork/title_received"
    return Race(call("PUT", path, {"state": "not_needed", "note": NOTE}), car)


def untick_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    saved_item(db, car, item="title_received")
    path = f"/cars/{car.id}/paperwork/title_received"
    return Race(call("PUT", path, {"state": "missing"}), car)


def add_own_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    body = {"name": BUYER, "state": "done", "note": NOTE}
    return Race(call("POST", f"/cars/{car.id}/paperwork", body), car)


def change_own_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    item = saved_item(db, car, name="Spare key")
    return Race(call("PUT", f"/paperwork/{item.id}", {"name": BUYER, "note": NOTE}), car)


def delete_own_item(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    item = saved_item(db, car, name="Spare key")
    return Race(call("DELETE", f"/paperwork/{item.id}"), car)


def save_estimates(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(call("PUT", f"/cars/{car.id}/bid-estimates", ESTIMATES), car)


def change_estimates(client: TestClient, db: Session, owner: User) -> Race:
    race = save_estimates(client, db, owner)
    assert race.request(client).status_code == 200
    path = f"/cars/{race.target.id}/bid-estimates"
    return Race(call("PUT", path, ESTIMATES | {"repairs_cents": 95_000}), race.target)


def snooze(**alert: Any) -> Request:
    return call("PUT", "/alerts/snooze", alert | {"until": SNOOZED_UNTIL})


def end_snooze(client: TestClient, target: Car | Loan, **alert: Any) -> Race:
    """The alert is snoozed first."""
    assert snooze(**alert)(client).status_code == 200
    query = "&".join(f"{key}={value}" for key, value in alert.items())
    return Race(call("DELETE", f"/alerts/snooze?{query}"), target)


def snooze_car(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return Race(snooze(kind="title", car_id=car.id), car)


def end_car_snooze(client: TestClient, db: Session, owner: User) -> Race:
    car = bought(db, owner)
    return end_snooze(client, car, kind="title", car_id=car.id)


def due_loan(db: Session, owner: User, car: Car | None = None) -> Loan:
    """With the alert that its first payment is due."""
    return make_loan(
        db,
        owner,
        {car or bought(db, owner): 500_000},
        start_date=dt.date(2026, 6, 1),
        first_due_date=dt.date(2026, 6, 20),
        notes=NOTE,
    )


def change_loan(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    return Race(call("PATCH", f"/loans/{loan.id}", {"lender": BUYER, "notes": NOTE}), loan)


def change_loan_cars(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    shares = [
        {"car_id": loan.shares[0].car_id, "principal_cents": 300_000},
        {"car_id": bought(db, owner).id, "principal_cents": 200_000},
    ]
    return Race(call("PATCH", f"/loans/{loan.id}", {"shares": shares}), loan)


def add_payment(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    body = {"amount_cents": 50_000, "notes": NOTE}
    return Race(call("POST", f"/loans/{loan.id}/payments", body), loan)


def add_payment_for_car(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    body = {"amount_cents": 50_000, "notes": NOTE, "car_id": loan.shares[0].car_id}
    return Race(call("POST", f"/loans/{loan.id}/payments", body), loan)


def change_payment(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    payment = make_loan_payment(db, loan, date=TODAY)
    body = {"amount_cents": 60_000, "notes": NOTE}
    return Race(call("PATCH", f"/loan-payments/{payment.id}", body), loan)


def delete_payment(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    payment = make_loan_payment(db, loan, date=TODAY)
    return Race(call("DELETE", f"/loan-payments/{payment.id}"), loan)


def delete_loan_twice(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    return Race(call("DELETE", f"/loans/{loan.id}"), loan)


def snooze_loan(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    return Race(snooze(kind="loan_due", loan_id=loan.id), loan)


def end_loan_snooze(client: TestClient, db: Session, owner: User) -> Race:
    loan = due_loan(db, owner)
    return end_snooze(client, loan, kind="loan_due", loan_id=loan.id)


def snooze_sold_car_loan(client: TestClient, db: Session, owner: User) -> Race:
    car = make_car(db, owner, Stage.SOLD, buyer_name=BUYER)
    loan = due_loan(db, owner, car)
    return Race(snooze(kind="sold_loan_open", car_id=car.id, loan_id=loan.id), loan)


def listed(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.LISTED, listed_date=LISTED_DATE)


def sale(car: Car) -> Request:
    body = {"sale_price_cents": 1_250_000, "buyer_name": BUYER, "pay_off_loans": True}
    return call("POST", f"/cars/{car.id}/sale", body)


def sell_with_payoff(client: TestClient, db: Session, owner: User) -> Race:
    car = listed(db, owner)
    return Race(sale(car), due_loan(db, owner, car))


def move_payoff(client: TestClient, db: Session, owner: User) -> Race:
    race = sell_with_payoff(client, db, owner)
    assert race.request(client).status_code == 200
    path = f"/cars/{race.target.shares[0].car_id}/sale"
    return Race(call("PATCH", path, {"sale_date": "2026-06-10"}), race.target)


def undo_payoff(client: TestClient, db: Session, owner: User) -> Race:
    race = sell_with_payoff(client, db, owner)
    assert race.request(client).status_code == 200
    return Race(call("DELETE", f"/cars/{race.target.shares[0].car_id}/sale"), race.target)


# The status when the request is saved, and when the car or loan was deleted first. A sale is the
# car's, so it goes through without the loan.
RACES: dict[str, tuple[Setup, int, int]] = {
    "add expense": (add_expense, 201, 404),
    "change expense": (change_expense, 200, 404),
    "delete expense": (delete_expense, 204, 404),
    "add offer": (add_offer, 201, 404),
    "change offer": (change_offer, 200, 404),
    "delete offer": (delete_offer, 200, 404),
    "add note": (add_note, 201, 404),
    "change note": (change_note, 200, 404),
    "delete note": (delete_note, 204, 404),
    "tick item": (tick_item, 200, 404),
    "change item": (change_item, 200, 404),
    "untick item": (untick_item, 200, 404),
    "add own item": (add_own_item, 201, 404),
    "change own item": (change_own_item, 200, 404),
    "delete own item": (delete_own_item, 204, 404),
    "save estimates": (save_estimates, 200, 404),
    "change estimates": (change_estimates, 200, 404),
    "snooze car": (snooze_car, 200, 409),
    "end car snooze": (end_car_snooze, 200, 409),
    "change loan": (change_loan, 200, 404),
    "change loan cars": (change_loan_cars, 200, 404),
    "add payment": (add_payment, 201, 404),
    "add payment for car": (add_payment_for_car, 201, 404),
    "change payment": (change_payment, 200, 404),
    "delete payment": (delete_payment, 204, 404),
    "delete loan twice": (delete_loan_twice, 204, 404),
    "snooze loan": (snooze_loan, 200, 409),
    "end loan snooze": (end_loan_snooze, 200, 409),
    "snooze sold car loan": (snooze_sold_car_loan, 200, 409),
    "sell with payoff": (sell_with_payoff, 200, 200),
    "move payoff": (move_payoff, 200, 200),
    "undo payoff": (undo_payoff, 200, 200),
}


def deletion(target: Car | Loan) -> Request:
    kind = "cars" if isinstance(target, Car) else "loans"
    return call("DELETE", f"/{kind}/{target.id}")


@pytest.mark.parametrize("name", RACES)
def test_beside_the_delete(racer: TestClient, owner: User, db: Session, name: str) -> None:
    setup, saved, gone = RACES[name]
    for _ in range(TRIES):
        race = setup(racer, db, owner)

        answer, deleted = at_once(racer, race.request, deletion(race.target))

        if name == "delete loan twice":
            assert sorted([answer.status_code, deleted.status_code]) == [204, 404]
        else:
            assert deleted.status_code == 204
            assert answer.status_code in [saved, gone]
        assert left_behind(race.target) == {}


# The same, one order at a time, so that every route is seen in both


def wait_for_a_blocked_request() -> None:
    """Until a request waits for a lock."""
    query = text(
        "SELECT count(*) FROM pg_stat_activity"
        " WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    deadline = time.monotonic() + 10
    with get_sessionmaker()() as db:
        while time.monotonic() < deadline:
            if db.execute(query).scalar_one():
                return
            # The activity is only read again in a new transaction.
            db.rollback()
            time.sleep(0.01)
    pytest.fail("No request waited for the lock")


@pytest.mark.parametrize("name", RACES)
def test_deleted_first(racer: TestClient, owner: User, db: Session, name: str) -> None:
    setup, _, gone = RACES[name]
    race = setup(racer, db, owner)
    model = type(race.target)

    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        try:
            other.scalar(select(model).where(model.id == race.target.id).with_for_update())
            future = pool.submit(race.request, racer)
            wait_for_a_blocked_request()
            other.execute(delete_rows(model).where(model.id == race.target.id))
            other.commit()
        finally:
            other.rollback()
        answer = future.result(timeout=30)

    check_answer(answer)
    assert answer.status_code == gone
    if gone == 404:
        assert answer.json() == {"detail": "Not found"}
    if gone == 409:
        assert answer.json() == {"detail": "This alert is not there now."}
    assert left_behind(race.target) == {}


@pytest.mark.parametrize("name", RACES)
def test_deleted_right_after(
    racer: TestClient, owner: User, db: Session, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    """The answer is ready before the car or loan is let go, so the delete cannot reach into it."""
    setup, saved, _ = RACES[name]
    race = setup(racer, db, owner)
    model = type(race.target)
    commit = Session.commit
    deleted = []

    def commit_then_delete(session: Session) -> None:
        commit(session)
        if not deleted:
            deleted.append(race.target.id)
            with get_sessionmaker()() as other:
                other.execute(delete_rows(model).where(model.id == race.target.id))
                commit(other)

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", commit_then_delete)
        answer = race.request(racer)

    assert deleted
    assert answer.status_code == saved
    assert left_behind(race.target) == {}


# A car that gets into a loan while it is deleted: one of the two is refused


def loan_body(*shares: tuple[Car, int]) -> dict[str, Any]:
    return {
        "lender": "Westlake Floor Plan",
        "start_date": "2026-06-01",
        "principal_cents": sum(cents for _, cents in shares),
        "apr_basis_points": 730,
        "term_months": 12,
        "first_due_date": "2026-07-01",
        "notes": NOTE,
        "shares": [{"car_id": car.id, "principal_cents": cents} for car, cents in shares],
    }


def adding_loan(db: Session, owner: User, *shares: tuple[Car, int]) -> Request:
    return call("POST", "/loans", loan_body(*shares))


def changing_loan(db: Session, owner: User, *shares: tuple[Car, int]) -> Request:
    """A loan of another car gets these cars instead."""
    loan = due_loan(db, owner)
    body = loan_body(*shares)
    return call(
        "PATCH",
        f"/loans/{loan.id}",
        {"principal_cents": body["principal_cents"], "shares": body["shares"]},
    )


INTO_A_LOAN = {"add loan": (adding_loan, 201), "change loan": (changing_loan, 200)}


@pytest.mark.parametrize("name", INTO_A_LOAN)
def test_into_a_loan_beside_the_delete(
    racer: TestClient, owner: User, db: Session, name: str
) -> None:
    make, saved = INTO_A_LOAN[name]
    for _ in range(TRIES):
        kept, car = bought(db, owner), bought(db, owner)
        request = make(db, owner, (car, 300_000), (kept, 200_000))

        answer, deleted = at_once(racer, request, deletion(car))

        if answer.status_code == saved:
            # In the loan, so it stays.
            assert deleted.status_code == 409
            assert left_behind(car) == {"cars": 1, "loan_shares": 1, "stage_changes": 1}
        else:
            assert field_errors(answer) == {"shares.0.car_id": "Not found"}
            assert deleted.status_code == 204
            assert left_behind(car) == {}
            assert left_behind(kept) == {"cars": 1, "stage_changes": 1}


@pytest.mark.parametrize("name", INTO_A_LOAN)
def test_into_a_loan_with_a_car_deleted_first(
    racer: TestClient, owner: User, db: Session, name: str
) -> None:
    make, _ = INTO_A_LOAN[name]
    kept, car = bought(db, owner), bought(db, owner)
    request = make(db, owner, (car, 300_000), (kept, 200_000))

    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        try:
            other.scalar(select(Car).where(Car.id == car.id).with_for_update())
            future = pool.submit(request, racer)
            wait_for_a_blocked_request()
            other.execute(delete_rows(Car).where(Car.id == car.id))
            other.commit()
        finally:
            other.rollback()
        answer = future.result(timeout=30)

    check_answer(answer)
    assert field_errors(answer) == {"shares.0.car_id": "Not found"}
    assert left_behind(car) == {}


# Another loan that is deleted meanwhile has no part in the request, but its figures are read


@pytest.mark.parametrize("name", ["add offer", "change offer", "delete offer"])
def test_offer_beside_deleting_a_loan_of_the_car(
    racer: TestClient, owner: User, db: Session, name: str
) -> None:
    setup, saved, _ = RACES[name]
    for _ in range(TRIES):
        race = setup(racer, db, owner)
        loan = due_loan(db, owner, race.target)

        answer, deleted = at_once(racer, race.request, deletion(loan))

        assert (answer.status_code, deleted.status_code) == (saved, 204)
        assert left_behind(loan) == {}


@pytest.mark.parametrize("name", ["snooze car", "end car snooze", "snooze loan"])
def test_snoozing_beside_deleting_another_loan(
    racer: TestClient, owner: User, db: Session, name: str
) -> None:
    setup, saved, _ = RACES[name]
    for _ in range(TRIES):
        race = setup(racer, db, owner)
        loan = due_loan(db, owner)

        answer, deleted = at_once(racer, race.request, deletion(loan))

        assert (answer.status_code, deleted.status_code) == (saved, 204)
        assert left_behind(loan) == {}


# More than one car or loan. They are always locked in the order of the id, cars before loans


def test_loans_over_the_same_cars_in_both_orders(
    racer: TestClient, owner: User, db: Session
) -> None:
    for _ in range(TRIES):
        a, b, c = (bought(db, owner) for _ in range(3))
        up, down = ((a, 100_000), (b, 100_000), (c, 100_000)), ((c, 1_000), (b, 1_000), (a, 1_000))

        answers = at_once(
            racer,
            adding_loan(db, owner, *up),
            adding_loan(db, owner, *down),
            changing_loan(db, owner, *up),
            changing_loan(db, owner, *down),
        )

        assert [answer.status_code for answer in answers] == [201, 201, 200, 200]
        # In the order they were sent, not the order they were locked.
        assert [share["car"]["id"] for share in answers[1].json()["shares"]] == [c.id, b.id, a.id]
        for car in (a, b, c):
            in_loans = select(func.count()).where(LoanShare.car_id == car.id)
            assert count(db, in_loans) == 4
            db.rollback()


def test_sales_and_payments_of_the_same_loans(racer: TestClient, owner: User, db: Session) -> None:
    for _ in range(TRIES):
        a, b = listed(db, owner), listed(db, owner)
        # The older loan has the higher id, so its order by date is not its order by id.
        first = make_loan(db, owner, {a: 300_000, b: 200_000}, start_date=dt.date(2026, 4, 1))
        second = make_loan(db, owner, {b: 100_000, a: 100_000}, start_date=dt.date(2026, 3, 3))
        shares = [
            {"car_id": b.id, "principal_cents": 200_000},
            {"car_id": a.id, "principal_cents": 300_000},
        ]

        answers = at_once(
            racer,
            sale(a),
            sale(b),
            call("PATCH", f"/loans/{first.id}", {"shares": shares}),
            call("POST", f"/loans/{second.id}/payments", {"amount_cents": 1_000}),
            snooze(kind="sold_loan_open", car_id=a.id, loan_id=second.id),
        )

        assert [answer.status_code for answer in answers[:4]] == [200, 200, 200, 201]
        # There while the car is sold and its share is not paid off, which is never saved here.
        assert answers[4].status_code == 409
        for car in (a, b):
            payoffs = select(LoanPayment.loan_id).where(LoanPayment.car_id == car.id)
            assert sorted(db.scalars(payoffs)) == [first.id, second.id]
            db.rollback()


def test_cars_of_a_loan_are_locked_in_the_order_of_the_id(
    racer: TestClient, owner: User, db: Session
) -> None:
    low, high = bought(db, owner), bought(db, owner)
    request = adding_loan(db, owner, (high, 100_000), (low, 100_000))

    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        try:
            other.scalar(select(Car).where(Car.id == low.id).with_for_update())
            future = pool.submit(request, racer)
            wait_for_a_blocked_request()
            # Still free, because the request waits for the other one first.
            free = select(Car).where(Car.id == high.id).with_for_update(nowait=True)
            assert other.scalar(free) is not None
        finally:
            other.rollback()
        assert future.result(timeout=30).status_code == 201


# Another user's rows


@pytest.mark.parametrize("name", RACES)
def test_another_users_rows_are_not_found_and_not_waited_for(
    racer: TestClient, owner: User, db: Session, name: str
) -> None:
    """Not even while they are locked, or waiting would give away that they are there."""
    setup, _, gone = RACES[name]
    race = setup(racer, db, owner)
    stranger = make_user(db)
    db.execute(text("UPDATE cars SET user_id = :id"), {"id": stranger.id})
    db.execute(text("UPDATE loans SET user_id = :id"), {"id": stranger.id})
    db.commit()
    before = left_behind(race.target)

    with get_sessionmaker()() as other, ThreadPoolExecutor(1) as pool:
        try:
            other.scalars(select(Car).with_for_update()).all()
            other.scalars(select(Loan).with_for_update()).all()
            answer = pool.submit(race.request, racer).result(timeout=10)
        finally:
            other.rollback()

    assert answer.status_code == (409 if gone == 409 else 404)
    assert left_behind(race.target) == before


@pytest.mark.parametrize("number", [0, 999_999, 2**31, 2**70, -(2**70)])
def test_snoozing_something_that_never_was_there(racer: TestClient, number: int) -> None:
    for alert in ({"car_id": number}, {"loan_id": number}, {"car_id": number, "loan_id": number}):
        query = "&".join(f"{key}={value}" for key, value in alert.items())
        for request in (
            snooze(kind="sold_loan_open", **alert),
            call("DELETE", f"/alerts/snooze?kind=sold_loan_open&{query}"),
        ):
            answer = request(racer)
            assert answer.status_code == 409
            assert answer.json() == {"detail": "This alert is not there now."}


def test_a_loan_that_never_was_there(racer: TestClient, owner: User, db: Session) -> None:
    for number in (bought(db, owner).id, 2**31):
        shares = [{"car_id": number, "principal_cents": 100_000}]
        assert call("PATCH", "/loans/999999", {"shares": shares})(racer).status_code == 404


# The helpers


def test_lock_owned_holds_only_the_users_own_rows(db: Session) -> None:
    owner, stranger = make_user(db), make_user(db)
    mine, theirs = make_car(db, owner), make_car(db, stranger)

    lock_owned(db, Car, [theirs.id, 999_999, mine.id], owner.id)

    with get_sessionmaker()() as other:

        def free(car: Car) -> Select[tuple[Car]]:
            return select(Car).where(Car.id == car.id).with_for_update(nowait=True)

        assert other.scalar(free(theirs)) is not None
        with pytest.raises(OperationalError, match="could not obtain lock"):
            other.scalar(free(mine))
        other.rollback()
    db.rollback()


def test_lock_child_holds_its_parent(db: Session) -> None:
    owner, stranger = make_user(db), make_user(db)
    car = make_car(db, owner)
    expense = make_expense(db, car)

    for row_id, user in [(expense.id, stranger), (999_999, owner)]:
        with pytest.raises(HTTPException) as exc_info:
            lock_child_or_404(db, Expense, row_id, Car, Expense.car_id, user.id)
        assert exc_info.value.status_code == 404
    assert lock_child_or_404(db, Expense, expense.id, Car, Expense.car_id, owner.id) is expense

    with get_sessionmaker()() as other:
        with pytest.raises(OperationalError, match="could not obtain lock"):
            other.scalar(select(Car).where(Car.id == car.id).with_for_update(nowait=True))
        other.rollback()
    db.rollback()
