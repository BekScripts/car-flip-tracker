import pytest
from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.api.ownership import get_owned_or_404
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
