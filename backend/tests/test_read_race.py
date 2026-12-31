"""Reading a car or a loan while it is deleted. It is read in a few queries, and the delete can come
between two of them. A list then leaves it out and opening it is a 404, as if it was read just
after. Never a 500, and nothing waits.
"""

import datetime as dt
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete as delete_rows
from sqlalchemy import event
from sqlalchemy.orm import Session

from app import cars, dates
from app.db import get_engine, get_sessionmaker
from app.models import Car, Loan, Stage, StageChange, User
from tests.factories import (
    AUCTION_DATE,
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
    make_user,
)
from tests.test_delete_race import TODAY, TRIES, at_once, call, deletion, due_loan, left_behind

NOT_FOUND = (404, {"detail": "Not found"})


@pytest.fixture(autouse=True)
def today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def with_expense(db: Session, owner: User, stage: str) -> Car:
    car = make_car(db, owner, stage)
    make_expense(db, car)
    return car


def paid_loan(db: Session, owner: User) -> Loan:
    loan = due_loan(db, owner)
    make_loan_payment(db, loan, date=TODAY)
    return loan


def lost_bid(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.LOST, max_bid_cents=700_000, lost_sold_for_cents=750_000)


def won_bid(db: Session, owner: User) -> Car:
    car = make_car(db, owner, Stage.REPAIR)
    car.stage_changes.append(StageChange(stage=Stage.BIDDING, date=AUCTION_DATE))
    db.commit()
    return car


# What each screen reads, and what is deleted meanwhile
Target = Callable[[Session, User], Car | Loan]
READS: dict[str, tuple[Target, str]] = {
    "car": (lambda db, owner: make_car(db, owner, Stage.REPAIR), "/cars/{id}"),
    "cars list": (lambda db, owner: make_car(db, owner, Stage.REPAIR), "/cars"),
    "home, a car in bidding": (lambda db, owner: make_car(db, owner), "/summary"),
    "home, a bought car": (lambda db, owner: with_expense(db, owner, Stage.REPAIR), "/summary"),
    "home, a sold car": (lambda db, owner: with_expense(db, owner, Stage.SOLD), "/summary"),
    "loan": (paid_loan, "/loans/{id}"),
    "loans list": (paid_loan, "/loans"),
    "reports, a lost bid": (lost_bid, "/reports"),
    "reports, a won bid": (won_bid, "/reports"),
    "reports, a sold car": (lambda db, owner: with_expense(db, owner, Stage.SOLD), "/reports"),
}


def answer_of(client: TestClient, path: str) -> tuple[int, Any]:
    response = call("GET", path)(client)
    return response.status_code, response.json()


def keep_some(db: Session, owner: User) -> None:
    """Cars that stay, each with an expense, so that every figure has something in it."""
    for stage in (Stage.BIDDING, Stage.LISTED, Stage.SOLD):
        car = make_car(db, owner, stage)
        if stage != Stage.BIDDING:
            make_expense(db, car)


@pytest.mark.parametrize("name", READS)
def test_beside_the_delete(client: TestClient, owner: User, db: Session, name: str) -> None:
    make, path = READS[name]
    keep_some(db, owner)
    for _ in range(TRIES):
        target = make(db, owner)
        url = path.format(id=target.id)
        before = answer_of(client, url)
        assert before[0] == 200

        read, deleted = at_once(client, call("GET", url), deletion(target))

        after = answer_of(client, url)
        assert after != before
        assert deleted.status_code == 204
        # Whole, or without it. Everything else is the same in both.
        assert (read.status_code, read.json()) in [before, after]
        assert left_behind(target) == {}


# The same with the delete forced between two of the queries


@contextmanager
def deleted_before_reading(table: str, *targets: Car | Loan) -> Iterator[list[int]]:
    """Delete the car or loan, or both in turn, right before the next query that reads the table."""
    deleted: list[int] = []

    def delete_first(*args: Any) -> None:
        if not deleted and f"FROM {table}" in args[2]:
            deleted.extend(target.id for target in targets)
            with get_sessionmaker()() as other:
                for target in targets:
                    model = type(target)
                    other.execute(delete_rows(model).where(model.id == target.id))
                    other.commit()

    event.listen(get_engine(), "before_cursor_execute", delete_first)
    try:
        yield deleted
    finally:
        event.remove(get_engine(), "before_cursor_execute", delete_first)


BETWEEN = [
    *((name, "stage_changes") for name in READS if "loan" not in name),
    # Its expenses are gone, but the car was read before.
    ("home, a bought car", "expenses"),
    ("home, a sold car", "expenses"),
    ("loan", "loan_shares"),
    ("loan", "loan_payments"),
    ("loans list", "loan_shares"),
    ("loans list", "loan_payments"),
    ("reports, a sold car", "expenses"),
]


@pytest.mark.parametrize(("name", "table"), BETWEEN)
def test_deleted_between_two_queries(
    client: TestClient, owner: User, db: Session, name: str, table: str
) -> None:
    make, path = READS[name]
    keep_some(db, owner)
    target = make(db, owner)
    url = path.format(id=target.id)
    before = answer_of(client, url)

    with deleted_before_reading(table, target) as deleted:
        answer = answer_of(client, url)

    assert deleted == [target.id]
    assert answer == answer_of(client, url) != before
    if "{id}" in path:
        assert answer == NOT_FOUND
    assert left_behind(target) == {}


def test_loan_and_then_its_car_deleted_between_two_queries(
    client: TestClient, owner: User, db: Session
) -> None:
    """The shares are read already, and their car is not there any more."""
    loan = paid_loan(db, owner)
    car = loan.shares[0].car

    with deleted_before_reading("cars", loan, car) as deleted:
        answer = answer_of(client, f"/loans/{loan.id}")

    assert deleted == [loan.id, car.id]
    assert answer == NOT_FOUND


@pytest.mark.parametrize("which", [0, 1])
def test_the_loans_list_beside_deleting_a_loan_and_then_a_car(
    client: TestClient, owner: User, db: Session, which: int
) -> None:
    """The same for the list, with either car of the loan. The other loan stays."""
    paid_loan(db, owner)
    without = answer_of(client, "/loans")
    cars_of_loan = [make_car(db, owner, Stage.REPAIR) for _ in range(2)]
    loan = make_loan(db, owner, dict.fromkeys(cars_of_loan, 250_000))

    with deleted_before_reading("cars", loan, cars_of_loan[which]) as deleted:
        answer = answer_of(client, "/loans")

    assert deleted == [loan.id, cars_of_loan[which].id]
    assert answer == without
    assert len(answer[1]["loans"]) == 1


@pytest.mark.parametrize("path", ["/cars", "/summary", "/reports", "/reports?all_time=true"])
def test_the_only_car_deleted_between_two_queries(
    client: TestClient, owner: User, db: Session, path: str
) -> None:
    """Home then says that there are no cars, as before the first one."""
    empty = answer_of(client, path)
    car = make_car(db, owner, Stage.SOLD)

    with deleted_before_reading("stage_changes", car) as deleted:
        answer = answer_of(client, path)

    assert deleted
    assert answer == empty


# Nothing else changes


@pytest.mark.parametrize(
    ("name", "tables"),
    [
        ("car", ["cars", "stage_changes"]),
        ("cars list", ["cars", "stage_changes"]),
        # The loans of the cars, without any.
        ("home, a bought car", ["cars", "expenses", "loans", "stage_changes"]),
        ("loan", ["loans", "loan_payments", "loan_shares", "cars"]),
        ("loans list", ["loans", "loan_payments", "loan_shares", "cars"]),
        (
            "reports, a sold car",
            ["cars", "expenses", "loans", "overhead", "stage_changes"],
        ),
    ],
)
def test_reading_takes_as_many_queries_as_before(
    client: TestClient, owner: User, db: Session, name: str, tables: list[str]
) -> None:
    """One for each table, and none of them locks."""
    make, path = READS[name]
    keep_some(db, owner)
    url = path.format(id=make(db, owner).id)
    statements: list[str] = []

    def record(*args: Any) -> None:
        statements.append(args[2])

    event.listen(get_engine(), "before_cursor_execute", record)
    try:
        assert answer_of(client, url)[0] == 200
    finally:
        event.remove(get_engine(), "before_cursor_execute", record)

    # The first ones check who is logged in.
    reads = [sql for sql in statements if "sessions" not in sql and "FROM users" not in sql]
    assert len(reads) == len(tables)
    for sql, table in zip(reads, tables, strict=True):
        assert f"FROM {table}" in sql
        assert "FOR UPDATE" not in sql and "FOR SHARE" not in sql


@pytest.mark.parametrize("name", READS)
def test_another_users_are_not_read(
    client: TestClient, owner: User, db: Session, name: str
) -> None:
    make, path = READS[name]
    keep_some(db, owner)
    # Without the id in the address, the answer is the same as when it is not there.
    before = answer_of(client, path) if "{id}" not in path else NOT_FOUND
    target = make(db, make_user(db))

    assert answer_of(client, path.format(id=target.id)) == before


def test_with_stage_changes(db: Session) -> None:
    owner = make_user(db)
    first, gone, last = (make_car(db, owner) for _ in range(3))
    # Dated before the one that is there, so the order of the id is not the order of the date.
    first.stage_changes.append(StageChange(stage=Stage.LOST, date=dt.date(2026, 1, 5)))
    db.execute(delete_rows(StageChange).where(StageChange.car_id == gone.id))
    db.commit()

    with get_sessionmaker()() as other:
        found = [other.get_one(Car, car.id) for car in (last, gone, first)]
        left = cars.with_stage_changes(other, found)

        # In the order given, and the history as the relationship loads it.
        assert [car.id for car in left] == [last.id, first.id]
        history = [(change.stage, change.date) for change in left[1].stage_changes]
        assert history == [(Stage.LOST, dt.date(2026, 1, 5)), (Stage.BIDDING, AUCTION_DATE)]
        assert not other.dirty
        assert cars.with_stage_changes(other, []) == []
