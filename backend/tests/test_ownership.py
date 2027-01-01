import pytest
from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.ownership import get_owned_or_404, lock_owned_or_404
from app.db import get_sessionmaker
from app.models import Car, Expense, StageChange
from tests.factories import make_car, make_expense, make_user


def test_loads_the_users_own_rows(db: Session) -> None:
    owner = make_user(db)
    car = make_car(db, owner)
    expense = make_expense(db, car)

    assert get_owned_or_404(db, Car, car.id, owner.id) is car
    assert get_owned_or_404(db, Expense, expense.id, owner.id) is expense
    change = car.stage_changes[0]
    assert get_owned_or_404(db, StageChange, change.id, owner.id) is change


def test_another_users_rows_are_not_found(db: Session) -> None:
    car = make_car(db, make_user(db))
    expense = make_expense(db, car)
    stranger = make_user(db)

    for model, row_id in [
        (Car, car.id),
        (Expense, expense.id),
        (StageChange, car.stage_changes[0].id),
    ]:
        with pytest.raises(HTTPException) as exc_info:
            get_owned_or_404(db, model, row_id, stranger.id)
        assert exc_info.value.status_code == 404


def test_missing_row_is_not_found(db: Session) -> None:
    user = make_user(db)

    with pytest.raises(HTTPException) as exc_info:
        get_owned_or_404(db, Car, 999_999, user.id)
    assert exc_info.value.status_code == 404


def test_locking_loads_only_the_users_own_rows(db: Session) -> None:
    owner = make_user(db)
    car = make_car(db, owner)
    stranger = make_user(db)

    assert lock_owned_or_404(db, Car, car.id, owner.id) is car
    db.rollback()
    for row_id in [car.id, 999_999]:
        with pytest.raises(HTTPException) as exc_info:
            lock_owned_or_404(db, Car, row_id, stranger.id)
        assert exc_info.value.status_code == 404


def test_locking_holds_the_row_until_the_transaction_ends(db: Session) -> None:
    owner = make_user(db)
    car = make_car(db, owner)

    lock_owned_or_404(db, Car, car.id, owner.id)

    with get_sessionmaker()() as other:
        locked = select(Car).where(Car.id == car.id).with_for_update(nowait=True)
        with pytest.raises(OperationalError, match="could not obtain lock"):
            other.execute(locked)
        other.rollback()
        db.commit()
        assert other.scalar(locked) is not None


def test_locking_reads_what_was_saved_since_the_row_was_loaded(db: Session) -> None:
    owner = make_user(db)
    car = make_car(db, owner, damage_notes="Old")
    with get_sessionmaker()() as other:
        other.execute(update(Car).where(Car.id == car.id).values(damage_notes="New"))
        other.commit()

    assert lock_owned_or_404(db, Car, car.id, owner.id).damage_notes == "New"
