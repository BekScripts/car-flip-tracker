"""A change to a car answers with the car as it saved it. The answer is built while the car is still
locked, so a change or delete of the same car right after cannot reach into it.
"""

from collections.abc import Callable, Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app import dates
from app.main import app
from app.models import Car, Expense, LoanPayment, Stage, User
from tests.conftest import ORIGIN
from tests.factories import make_car, make_loan
from tests.test_same_moment import (
    BUYER,
    LISTED_DATE,
    TODAY,
    Request,
    at_once,
    change_sale,
    delete,
    edit,
    move,
    sale,
    undo_sale,
    undo_win,
)

# Each pair is sent this many times, as one try does not always hit the same moment.
TRIES = 25

# A change, and the stage the car is in before it.
CHANGES: dict[str, tuple[str, Callable[[Car], Request]]] = {
    "edit": (Stage.REPAIR, lambda car: edit(car, damage_notes="New tires")),
    "move": (Stage.SHIPPING, lambda car: move(car, Stage.REPAIR)),
    "undo win": (Stage.REPAIR, undo_win),
    "sale": (Stage.LISTED, lambda car: sale(car)),
    "sale change": (Stage.SOLD, lambda car: change_sale(car, buyer_name=f"{BUYER} Jr")),
    "undo sale": (Stage.SOLD, undo_sale),
}

# Two changes that can both be made, one after the other, and the stage the car is in before them.
PAIRS: dict[str, tuple[str, Callable[[Car], Request], Callable[[Car], Request]]] = {
    "two moves": (
        Stage.SHIPPING,
        lambda car: move(car, Stage.REPAIR),
        lambda car: move(car, Stage.LISTED),
    ),
    "sale and listing": (Stage.BOUGHT, lambda car: sale(car), lambda car: move(car, Stage.LISTED)),
    "sale and undoing the win": (Stage.BOUGHT, lambda car: sale(car), undo_win),
    "sale change and undoing the sale": (
        Stage.SOLD,
        lambda car: change_sale(car, buyer_name=f"{BUYER} Jr"),
        undo_sale,
    ),
    "edit and listing": (
        Stage.REPAIR,
        lambda car: edit(car, damage_notes="New tires"),
        lambda car: move(car, Stage.LISTED),
    ),
    "edit and undoing the win": (
        Stage.REPAIR,
        lambda car: edit(car, purchase_price_cents=900_000),
        undo_win,
    ),
}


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


def a_car(db: Session, owner: User, stage: str) -> Car:
    if stage == Stage.LISTED:
        return make_car(db, owner, stage, listed_date=LISTED_DATE)
    if stage == Stage.SOLD:
        return make_car(db, owner, stage, buyer_name=BUYER)
    return make_car(db, owner, stage)


def assert_whole(answer: dict[str, Any]) -> None:
    """The answer fits itself: its stage is the last one of its own history, from its date."""
    last = max(answer["stage_changes"], key=lambda change: change["id"])
    assert (answer["stage"], answer["stage_date"]) == (last["stage"], last["date"])


def car_part(answer: dict[str, Any]) -> dict[str, Any]:
    """The answer without what a sale route adds about payoffs."""
    return {
        key: value
        for key, value in answer.items()
        if key not in {"moved_payoffs", "deleted_payoffs", "kept_payoffs"}
    }


# At the same moment


@pytest.mark.parametrize("name", CHANGES)
def test_change_and_delete(racer: TestClient, owner: User, db: Session, name: str) -> None:
    stage, change = CHANGES[name]
    for _ in range(TRIES):
        car = a_car(db, owner, stage)

        changed, deleted = at_once(racer, change(car), delete(car))

        # Deleted either way. The change saved first and answers with it, or finds no car.
        assert deleted.status_code == 204
        assert changed.status_code in [200, 404]
        if changed.status_code == 200:
            assert_whole(changed.json())
            assert changed.json()["id"] == car.id
        assert db.scalar(select(func.count()).where(Car.id == car.id)) == 0


@pytest.mark.parametrize("name", PAIRS)
def test_two_changes(racer: TestClient, owner: User, db: Session, name: str) -> None:
    stage, first, second = PAIRS[name]
    for _ in range(TRIES):
        car = a_car(db, owner, stage)

        responses = at_once(racer, first(car), second(car))

        assert any(response.status_code == 200 for response in responses)
        for response in responses:
            if response.status_code == 200:
                assert_whole(response.json())


# One after the other


def test_edit_answers_what_a_read_gives(client: TestClient, owner: User, db: Session) -> None:
    car = a_car(db, owner, Stage.REPAIR)
    before = client.get(f"/api/cars/{car.id}").json()

    answer = client.patch(
        f"/api/cars/{car.id}", json={"damage_notes": "New tires", "mileage": 81_000}
    )

    assert answer.status_code == 200
    assert answer.json() == client.get(f"/api/cars/{car.id}").json()
    assert answer.json()["damage_notes"] == "New tires"
    assert answer.json()["updated_at"] > before["updated_at"]


def test_move_dated_before_the_last_answers_what_a_read_gives(
    client: TestClient, owner: User, db: Session
) -> None:
    car = a_car(db, owner, Stage.SHIPPING)
    before = client.get(f"/api/cars/{car.id}").json()

    answer = client.post(
        f"/api/cars/{car.id}/stage", json={"stage": "repair", "date": "2026-03-01"}
    )

    assert answer.status_code == 200
    assert answer.json() == client.get(f"/api/cars/{car.id}").json()
    # In date order, so the move comes first, though it was made last.
    assert [change["stage"] for change in answer.json()["stage_changes"]] == [
        "repair",
        "shipping",
    ]
    assert (answer.json()["stage"], answer.json()["stage_date"]) == ("repair", "2026-03-01")
    assert answer.json()["updated_at"] > before["updated_at"]


def test_undo_win_answers_what_a_read_gives(client: TestClient, owner: User, db: Session) -> None:
    car = a_car(db, owner, Stage.REPAIR)

    answer = client.delete(f"/api/cars/{car.id}/purchase")

    assert answer.status_code == 200
    assert answer.json() == client.get(f"/api/cars/{car.id}").json()
    assert (answer.json()["stage"], answer.json()["purchase_price_cents"]) == ("bidding", None)


def test_sale_dated_before_the_last_move_answers_what_a_read_gives(
    client: TestClient, owner: User, db: Session
) -> None:
    car = a_car(db, owner, Stage.REPAIR)
    make_loan(db, owner, {car: 500_000})
    assert client.post(f"/api/cars/{car.id}/stage", json={"stage": "listed"}).status_code == 200

    answer = client.post(
        f"/api/cars/{car.id}/sale",
        json={
            "sale_price_cents": 1_250_000,
            "sale_date": "2026-05-01",
            "buyer_name": BUYER,
            "selling_fees_cents": 45_000,
            "pay_off_loans": True,
        },
    )

    assert answer.status_code == 200
    assert answer.json() == client.get(f"/api/cars/{car.id}").json()
    # In date order, so the sale comes before the listing, though it was made last.
    assert [change["stage"] for change in answer.json()["stage_changes"]] == [
        "repair",
        "sold",
        "listed",
    ]
    assert (answer.json()["stage"], answer.json()["stage_date"]) == ("sold", "2026-05-01")


def test_sale_change_answers_what_a_read_gives(
    client: TestClient, owner: User, db: Session
) -> None:
    car = a_car(db, owner, Stage.REPAIR)
    make_loan(db, owner, {car: 500_000})
    assert client.post(f"/api/cars/{car.id}/stage", json={"stage": "listed"}).status_code == 200
    sold = client.post(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_250_000, "pay_off_loans": True}
    )
    assert sold.status_code == 200

    answer = client.patch(
        f"/api/cars/{car.id}/sale", json={"sale_date": "2026-05-01", "buyer_name": BUYER}
    )

    assert answer.status_code == 200
    assert car_part(answer.json()) == client.get(f"/api/cars/{car.id}").json()
    assert [change["stage"] for change in answer.json()["stage_changes"]] == [
        "repair",
        "sold",
        "listed",
    ]
    assert answer.json()["updated_at"] > sold.json()["updated_at"]
    (moved,) = answer.json()["moved_payoffs"]
    assert (moved["old_date"], moved["new_date"]) == (TODAY.isoformat(), "2026-05-01")
    assert (answer.json()["deleted_payoffs"], answer.json()["kept_payoffs"]) == ([], [])


def test_undo_sale_answers_what_a_read_gives(client: TestClient, owner: User, db: Session) -> None:
    car = a_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000})
    sold = client.post(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_250_000, "pay_off_loans": True}
    )
    assert sold.status_code == 200

    answer = client.delete(f"/api/cars/{car.id}/sale")

    assert answer.status_code == 200
    assert car_part(answer.json()) == client.get(f"/api/cars/{car.id}").json()
    assert [change["stage"] for change in answer.json()["stage_changes"]] == [
        "listed",
        "sold",
        "listed",
    ]
    (deleted,) = answer.json()["deleted_payoffs"]
    assert deleted["lender"] == "Westlake Floor Plan"


# When saving fails


@pytest.mark.parametrize("name", CHANGES)
def test_failed_save_answers_no_success(
    racer: TestClient,
    owner: User,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    name: str,
) -> None:
    stage, change = CHANGES[name]
    car = a_car(db, owner, stage)
    before = racer.get(f"/api/cars/{car.id}").json()
    commit = Session.commit

    def lose_connection(session: Session) -> None:
        # Only the commit of the change, once it holds a car, and not the login's.
        if any(isinstance(row, Car) for row in session.identity_map.values()):
            raise OperationalError("COMMIT", None, Exception("The connection was lost"))
        commit(session)

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", lose_connection)
        response = change(car)(racer)

    assert response.status_code == 500
    assert racer.get(f"/api/cars/{car.id}").json() == before
    assert db.scalar(select(func.count()).select_from(Expense)) == 0
    assert db.scalar(select(func.count()).select_from(LoanPayment)) == 0
