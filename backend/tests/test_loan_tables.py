import datetime as dt
from collections.abc import Callable
from typing import Any

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.ownership import get_owned_or_404
from app.db import Base
from app.loans import CarLoanFigures, car_loan_figures, follow, payments_of, terms_of
from app.models import Car, Loan, LoanPayment, LoanShare, Stage, User
from tests.factories import (
    LOAN_FIRST_DUE,
    LOAN_START,
    make_car,
    make_loan,
    make_loan_payment,
    make_user,
)


def assert_rejected(db: Session, constraint: str, change: Callable[[], Any]) -> None:
    change()
    # Committing, because some foreign keys are only checked then.
    with pytest.raises(IntegrityError) as exc_info:
        db.commit()
    assert exc_info.value.orig is not None
    assert exc_info.value.orig.diag.constraint_name == constraint  # type: ignore[attr-defined]
    db.rollback()


def count(db: Session, model: type[Base]) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


@pytest.fixture
def owner(db: Session) -> User:
    return make_user(db)


@pytest.fixture
def car(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.BOUGHT)


# Tables


def test_factory_makes_a_valid_loan(db: Session, owner: User, car: Car) -> None:
    other = make_car(db, owner, Stage.REPAIR)

    loan = make_loan(db, owner, {car: 600_000, other: 400_000})
    payment = make_loan_payment(db, loan)
    for_one_car = make_loan_payment(db, loan, car_id=other.id, amount_cents=1_000)

    assert loan.principal_cents == 1_000_000
    assert [share.car for share in loan.shares] == [car, other]
    assert loan.payments == [payment, for_one_car]


@pytest.mark.parametrize(
    ("field", "value", "constraint"),
    [
        ("principal_cents", 0, "ck_loans_principal_above_zero"),
        ("apr_basis_points", -1, "ck_loans_apr_not_negative"),
        ("term_months", 0, "ck_loans_term_above_zero"),
        ("monthly_payment_cents", 0, "ck_loans_monthly_payment_above_zero"),
        ("fees_cents", -1, "ck_loans_fees_not_negative"),
        ("first_due_date", LOAN_START, "ck_loans_first_due_after_start"),
    ],
)
def test_loan_checks(
    db: Session, owner: User, car: Car, field: str, value: Any, constraint: str
) -> None:
    loan = make_loan(db, owner, {car: 500_000})

    assert_rejected(db, constraint, lambda: setattr(loan, field, value))


def test_a_share_needs_principal(db: Session, owner: User, car: Car) -> None:
    loan = make_loan(db, owner, {car: 500_000})

    assert_rejected(
        db,
        "ck_loan_shares_principal_above_zero",
        lambda: setattr(loan.shares[0], "principal_cents", 0),
    )


def test_a_car_is_in_a_loan_once(db: Session, owner: User, car: Car) -> None:
    loan = make_loan(db, owner, {car: 500_000})

    assert_rejected(
        db,
        "uq_loan_shares_loan_id",
        lambda: db.add(LoanShare(loan_id=loan.id, car_id=car.id, principal_cents=1)),
    )


def test_a_car_can_be_in_two_loans(db: Session, owner: User, car: Car) -> None:
    make_loan(db, owner, {car: 500_000})
    make_loan(db, owner, {car: 200_000}, lender="Second Bank")

    assert count(db, LoanShare) == 2


def test_a_payment_needs_an_amount(db: Session, owner: User, car: Car) -> None:
    payment = make_loan_payment(db, make_loan(db, owner, {car: 500_000}))

    assert_rejected(
        db, "ck_loan_payments_amount_above_zero", lambda: setattr(payment, "amount_cents", 0)
    )


def test_a_payment_for_one_car_must_be_for_a_car_in_the_loan(
    db: Session, owner: User, car: Car
) -> None:
    loan = make_loan(db, owner, {car: 500_000})
    outside = make_car(db, owner, Stage.BOUGHT)

    assert_rejected(
        db,
        "fk_loan_payments_loan_id_car_id_loan_shares",
        lambda: db.add(
            LoanPayment(loan_id=loan.id, date=LOAN_FIRST_DUE, amount_cents=1, car_id=outside.id)
        ),
    )


def test_a_car_with_a_loan_cannot_be_deleted(db: Session, owner: User, car: Car) -> None:
    make_loan(db, owner, {car: 500_000})

    assert_rejected(db, "fk_loan_shares_car_id_cars", lambda: db.delete(car))


def test_a_share_with_payments_for_its_car_cannot_be_removed(
    db: Session, owner: User, car: Car
) -> None:
    other = make_car(db, owner, Stage.BOUGHT)
    loan = make_loan(db, owner, {car: 500_000, other: 100_000})
    make_loan_payment(db, loan, car_id=other.id)

    assert_rejected(db, "fk_loan_payments_loan_id_car_id_loan_shares", lambda: loan.shares.pop())


def test_deleting_a_loan_deletes_its_shares_and_payments(
    db: Session, owner: User, car: Car
) -> None:
    loan = make_loan(db, owner, {car: 500_000})
    make_loan_payment(db, loan)
    make_loan_payment(db, loan, car_id=car.id)
    kept = make_loan(db, owner, {car: 100_000})
    make_loan_payment(db, kept)

    db.delete(loan)
    db.commit()

    assert db.scalars(select(LoanShare.loan_id)).all() == [kept.id]
    assert db.scalars(select(LoanPayment.loan_id)).all() == [kept.id]
    assert db.get(Car, car.id) is car


def test_deleting_a_user_deletes_their_cars_and_loans(db: Session, owner: User, car: Car) -> None:
    loan = make_loan(db, owner, {car: 500_000})
    make_loan_payment(db, loan, car_id=car.id)
    stranger = make_user(db)
    make_loan(db, stranger, {make_car(db, stranger, Stage.BOUGHT): 100_000})

    db.delete(owner)
    db.commit()

    assert (count(db, Car), count(db, Loan), count(db, LoanShare), count(db, LoanPayment)) == (
        1,
        1,
        1,
        0,
    )


def test_another_users_loans_are_not_found(db: Session, owner: User, car: Car) -> None:
    loan = make_loan(db, owner, {car: 500_000})
    payment = make_loan_payment(db, loan)
    stranger = make_user(db)

    for model, row_id in [
        (Loan, loan.id),
        (LoanShare, loan.shares[0].id),
        (LoanPayment, payment.id),
    ]:
        assert get_owned_or_404(db, model, row_id, owner.id).id == row_id
        with pytest.raises(HTTPException) as exc_info:
            get_owned_or_404(db, model, row_id, stranger.id)
        assert exc_info.value.status_code == 404


# Loan cost and loan cash for the profit calculations


def test_car_loan_figures_add_up_every_loan_of_each_car(db: Session, owner: User, car: Car) -> None:
    other = make_car(db, owner, Stage.REPAIR)
    without_loan = make_car(db, owner, Stage.LISTED)
    shared = make_loan(db, owner, {car: 600_000, other: 400_000}, fees_cents=15_000)
    make_loan_payment(db, shared, date=LOAN_FIRST_DUE, amount_cents=75_000)
    make_loan_payment(db, shared, date=dt.date(2026, 4, 20), amount_cents=20_000, car_id=car.id)
    second = make_loan(db, owner, {car: 100_000}, fees_cents=0, lender="Second Bank")
    on = dt.date(2026, 6, 1)

    figures = car_loan_figures(db, [car.id, other.id, without_loan.id], on)

    shared_status = follow(terms_of(shared), payments_of(shared), on)
    second_status = follow(terms_of(second), payments_of(second), on)
    assert figures == {
        car.id: CarLoanFigures(
            shared_status.loan_cost_by_car()[car.id] + second_status.loan_cost_by_car()[car.id],
            shared_status.loan_cash_by_car()[car.id] + second_status.loan_cash_by_car()[car.id],
            owed_cents=shared_status.payoff_by_car()[car.id]
            + second_status.payoff_by_car()[car.id],
        ),
        other.id: CarLoanFigures(
            shared_status.loan_cost_by_car()[other.id],
            shared_status.loan_cash_by_car()[other.id],
            owed_cents=shared_status.payoff_by_car()[other.id],
        ),
        without_loan.id: CarLoanFigures(0, 0),
    }
    # Car 1's cash: fees 90.00 - 6,000.00 + 450.00 of the first payment + 200.00, and
    # 0 - 1,000.00 from the second loan.
    assert figures[car.id].loan_cash_cents == 9_000 - 600_000 + 45_000 + 20_000 - 100_000
    assert figures[car.id].loan_cost_cents > 9_000


def test_car_loan_figures_only_look_at_the_cars_asked_for(
    db: Session, owner: User, car: Car
) -> None:
    other = make_car(db, owner, Stage.REPAIR)
    make_loan(db, owner, {car: 600_000, other: 400_000})

    assert car_loan_figures(db, [other.id], LOAN_START).keys() == {other.id}
    assert car_loan_figures(db, [], LOAN_START) == {}
