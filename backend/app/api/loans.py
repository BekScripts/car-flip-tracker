"""Loans, with their cars and payments. The rules are in "Loans" in docs/domain.md.

Every figure is worked out by app.loans from the full payment history, on today's date. They are
estimates: the lender's statement is the final word. Account numbers are never asked for or stored.
"""

import datetime as dt
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from fractions import Fraction
from typing import Annotated, Any

from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import dates, loans
from app.api.cars import Db, RequiredText, refuse
from app.api.fields import MAX_INTEGER, Cents, OptionalText
from app.api.ownership import (
    first_or_404,
    get_owned_or_404,
    lock_child_or_404,
    lock_owned,
    lock_owned_or_404,
    possible_ids,
)
from app.api.security import CurrentSession
from app.models import PURCHASED_STAGES, Car, Loan, LoanPayment, LoanShare, Stage
from app.money import round_cents, split_cents

router = APIRouter()

# 30 years. Far above any car loan, it keeps the due date math small.
MAX_TERM_MONTHS = 360
# A date typed with a two-digit year, such as 0026, is far outside these and is refused.
EARLIEST_START = dt.date(2000, 1, 1)
# How far ahead the start, and the first due date after the start, may be.
MAX_MONTHS_AHEAD = 12

PositiveCents = Annotated[int, Field(gt=0, le=MAX_INTEGER)]
Apr = Annotated[int, Field(ge=0, le=loans.MAX_APR_BASIS_POINTS)]
TermMonths = Annotated[int, Field(gt=0, le=MAX_TERM_MONTHS)]

OVERPAID = "This is more than the payoff amount on that date. The extra counts as loan cost."


# Requests


class ShareInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    car_id: int
    # The part of the principal that paid for this car.
    principal_cents: PositiveCents


class LoanCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lender: RequiredText
    start_date: dt.date
    principal_cents: PositiveCents
    # Leave out one of these two, and it is worked out from the other.
    apr_basis_points: Apr | None = None
    monthly_payment_cents: PositiveCents | None = None
    term_months: TermMonths
    first_due_date: dt.date
    # Paid to the lender for the loan, apart from interest.
    fees_cents: Cents = 0
    notes: OptionalText = None
    # They must add up to the principal.
    shares: list[ShareInput] = Field(min_length=1)


class LoanUpdate(BaseModel):
    """Only the fields sent are changed. Shares sent replace all of them.

    Send the APR or the monthly payment as null, and it is worked out again from the other.
    """

    model_config = ConfigDict(extra="forbid")

    lender: RequiredText | None = None
    start_date: dt.date | None = None
    principal_cents: PositiveCents | None = None
    apr_basis_points: Apr | None = None
    monthly_payment_cents: PositiveCents | None = None
    term_months: TermMonths | None = None
    first_due_date: dt.date | None = None
    fees_cents: Cents | None = None
    notes: OptionalText = None
    shares: list[ShareInput] | None = Field(default=None, min_length=1)

    @field_validator(
        "lender",
        "start_date",
        "principal_cents",
        "term_months",
        "first_due_date",
        "fees_cents",
        "shares",
        mode="before",
    )
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


class PaymentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Today when left out.
    date: dt.date | None = None
    amount_cents: PositiveCents
    # Only for a payment for one car's share, such as paying it off when the car sells.
    car_id: int | None = None
    notes: OptionalText = None


class PaymentUpdate(BaseModel):
    """Only the fields sent are changed. A car_id of null makes it a payment for the whole loan."""

    model_config = ConfigDict(extra="forbid")

    date: dt.date | None = None
    amount_cents: PositiveCents | None = None
    car_id: int | None = None
    notes: OptionalText = None

    @field_validator("date", "amount_cents", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


# Responses


class LoanCar(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    year: int
    make: str
    model: str
    trim: str | None
    stage: Stage


class ShareResponse(BaseModel):
    car: LoanCar
    principal_cents: int
    # Its part of the lender fees, in proportion to the original principal.
    fees_cents: int
    # The principal still owed.
    balance_cents: int
    payoff_cents: int
    # All interest counted up to today, paid or not.
    interest_cents: int
    paid_cents: int


class PaymentPartResponse(BaseModel):
    """What a payment did to one car's share."""

    car_id: int
    amount_cents: int
    interest_cents: int
    principal_cents: int
    # Above the payoff amount. It counts as loan cost.
    overpaid_cents: int


class PaymentResponse(BaseModel):
    id: int
    loan_id: int
    date: dt.date
    amount_cents: int
    car_id: int | None
    notes: str | None
    # True when it paid off the car's share as part of recording its sale. Undoing the sale
    # deletes it, and a new sale date moves it.
    with_sale: bool
    # How it was used. These add up to the amount.
    interest_cents: int
    principal_cents: int
    overpaid_cents: int
    # By car, only the cars it went to.
    parts: list[PaymentPartResponse]
    created_at: dt.datetime
    updated_at: dt.datetime


class SavedPayment(PaymentResponse):
    # Set when the payment is above the payoff amount. It is saved anyway.
    warning: str | None


class DueResponse(BaseModel):
    date: dt.date
    amount_cents: int


class LoanSummary(BaseModel):
    id: int
    lender: str
    start_date: dt.date
    principal_cents: int
    apr_basis_points: int
    term_months: int
    monthly_payment_cents: int
    first_due_date: dt.date
    fees_cents: int
    notes: str | None
    created_at: dt.datetime
    updated_at: dt.datetime
    cars: list[LoanCar]
    # Paid so far, and how it was used. The three parts add up to it.
    paid_cents: int
    paid_principal_cents: int
    paid_interest_cents: int
    paid_overpaid_cents: int
    # The principal still owed.
    balance_cents: int
    # What it takes to pay off the whole loan today.
    payoff_cents: int
    # Empty once paid off, or when the last due date has passed. Then all of it is overdue.
    next_due: DueResponse | None
    overdue_cents: int
    # The part of the principal paid off: 2500 is 25%.
    progress_basis_points: int


class LoanDetail(LoanSummary):
    shares: list[ShareResponse]
    # Newest first.
    payments: list[PaymentResponse]


class LoanList(BaseModel):
    # The newest loan first.
    loans: list[LoanSummary]
    # The payoff amount of every loan today.
    owed_cents: int
    # What is overdue, plus the next payments that fall due this month.
    due_this_month_cents: int
    # The interest part of the payments dated this year.
    interest_paid_this_year_cents: int


# Working out the figures


@dataclass(frozen=True)
class Figures:
    """A loan on a date, with each payment's split by payment id."""

    status: loans.LoanStatus
    splits: dict[int, loans.PaymentSplit]
    next_due: loans.Due | None
    overdue_cents: int


def figures_of(loan: Loan, on: dt.date) -> Figures:
    terms, payments = loans.terms_of(loan), loans.payments_of(loan)
    status = loans.follow(terms, payments, on)
    # follow applies the payments up to the date in the order of payments_of, which sorts like this.
    made = [p for p in sorted(loan.payments, key=lambda p: (p.date, p.id)) if p.date <= on]
    return Figures(
        status=status,
        splits={payment.id: split for payment, split in zip(made, status.payments, strict=True)},
        next_due=loans.next_due(terms, payments, on),
        overdue_cents=loans.overdue_cents(terms, payments, on),
    )


def shown_split(
    cents: int, interest: Fraction, principal: Fraction, overpaid: Fraction
) -> list[int]:
    """Interest, principal and overpaid in cents, adding up to the amount."""
    if cents == 0:
        return [0, 0, 0]
    return split_cents(cents, [interest, principal, overpaid])


def payment_response(payment: LoanPayment, figures: Figures) -> dict[str, Any]:
    split = figures.splits.get(payment.id)
    parts = list(split.parts.values()) if split else []
    interest, principal, overpaid = shown_split(
        payment.amount_cents,
        sum((part.interest for part in parts), Fraction(0)),
        sum((part.principal for part in parts), Fraction(0)),
        sum((part.overpaid for part in parts), Fraction(0)),
    )
    return {
        "id": payment.id,
        "loan_id": payment.loan_id,
        "date": payment.date,
        "amount_cents": payment.amount_cents,
        "car_id": payment.car_id,
        "notes": payment.notes,
        "with_sale": payment.sale_stage_change_id is not None,
        "interest_cents": interest,
        "principal_cents": principal,
        "overpaid_cents": overpaid,
        "parts": [
            PaymentPartResponse(
                car_id=part.car_id,
                amount_cents=part.amount_cents,
                interest_cents=shown[0],
                principal_cents=shown[1],
                overpaid_cents=shown[2],
            )
            for part in parts
            for shown in [part.shown()]
        ],
        "created_at": payment.created_at,
        "updated_at": payment.updated_at,
    }


def summary_of(loan: Loan, figures: Figures) -> dict[str, Any]:
    status = figures.status
    shares = status.shares.values()
    principal_paid = sum((s.principal_cents - s.principal_left for s in shares), Fraction(0))
    interest, principal, overpaid = shown_split(
        status.paid_cents,
        sum((s.interest_paid for s in shares), Fraction(0)),
        principal_paid,
        sum((s.overpaid for s in shares), Fraction(0)),
    )
    due = figures.next_due
    return {
        "id": loan.id,
        "lender": loan.lender,
        "start_date": loan.start_date,
        "principal_cents": loan.principal_cents,
        "apr_basis_points": loan.apr_basis_points,
        "term_months": loan.term_months,
        "monthly_payment_cents": loan.monthly_payment_cents,
        "first_due_date": loan.first_due_date,
        "fees_cents": loan.fees_cents,
        "notes": loan.notes,
        "created_at": loan.created_at,
        "updated_at": loan.updated_at,
        "cars": [LoanCar.model_validate(share.car) for share in loan.shares],
        "paid_cents": status.paid_cents,
        "paid_principal_cents": principal,
        "paid_interest_cents": interest,
        "paid_overpaid_cents": overpaid,
        "balance_cents": round_cents(sum((s.principal_left for s in shares), Fraction(0))),
        "payoff_cents": status.payoff_cents,
        "next_due": due and DueResponse(date=due.date, amount_cents=due.amount_cents),
        "overdue_cents": figures.overdue_cents,
        "progress_basis_points": round_cents(
            principal_paid * loans.BASIS_POINTS / loan.principal_cents
        ),
    }


def detail_of(loan: Loan) -> LoanDetail:
    figures = figures_of(loan, dates.today())
    status = figures.status
    payoff, balance = status.payoff_by_car(), status.principal_left_by_car()
    interest = status.interest_by_car()
    return LoanDetail(
        **summary_of(loan, figures),
        shares=[
            ShareResponse(
                car=LoanCar.model_validate(share.car),
                principal_cents=share.principal_cents,
                fees_cents=status.shares[share.car_id].fees_cents,
                balance_cents=balance[share.car_id],
                payoff_cents=payoff[share.car_id],
                interest_cents=interest[share.car_id],
                paid_cents=status.shares[share.car_id].paid_cents,
            )
            for share in loan.shares
        ],
        payments=[
            PaymentResponse(**payment_response(payment, figures))
            for payment in sorted(loan.payments, key=lambda p: (p.date, p.id), reverse=True)
        ],
    )


def saved_loan(db: Session, loan: Loan) -> LoanDetail:
    """Save, with the answer built before the commit lets the loan go, as in save_car()."""
    db.flush()
    answer = detail_of(loan)
    db.commit()
    return answer


def saved_payment(db: Session, payment: LoanPayment) -> SavedPayment:
    """The same for a payment."""
    db.flush()
    figures = figures_of(payment.loan, dates.today())
    response = payment_response(payment, figures)
    db.commit()
    return SavedPayment(**response, warning=OVERPAID if response["overpaid_cents"] else None)


# Checks


def capitalized(message: str) -> str:
    return message[:1].upper() + message[1:]


def check_loan(
    db: Session, loan: Loan, values: dict[str, Any], shares: Sequence[ShareInput], user_id: int
) -> None:
    """Refuse terms and shares that do not fit, and work out the APR or the monthly payment."""
    problems: dict[str, str] = {}
    start, first_due = values["start_date"], values["first_due_date"]
    # Due dates past the year 9999 would break every figure, so the dates stay near today.
    if start < EARLIEST_START:
        problems["start_date"] = f"Must be in {EARLIEST_START.year} or later"
    elif start > loans.add_months(dates.today(), MAX_MONTHS_AHEAD):
        problems["start_date"] = "Must not be more than a year from today"
    if first_due <= start:
        problems["first_due_date"] = "Must be after the start date"
    elif "start_date" not in problems and first_due > loans.add_months(start, MAX_MONTHS_AHEAD):
        problems["first_due_date"] = "Must be within a year of the start date"

    principal, term = values["principal_cents"], values["term_months"]
    apr, payment = values["apr_basis_points"], values["monthly_payment_cents"]
    if apr is None and payment is None:
        problems["apr_basis_points"] = "Enter the APR or the monthly payment"
        problems["monthly_payment_cents"] = "Enter the APR or the monthly payment"
    elif payment is None:
        values["monthly_payment_cents"] = loans.monthly_payment(principal, apr, term)
        if values["monthly_payment_cents"] == 0:
            problems["monthly_payment_cents"] = "Comes out below one cent. Check the principal"
        elif values["monthly_payment_cents"] > MAX_INTEGER:
            problems["monthly_payment_cents"] = (
                "Comes out above the largest amount that can be stored."
                " Check the principal, APR and term"
            )
    elif apr is None:
        try:
            values["apr_basis_points"] = loans.apr_from_payment(principal, payment, term)
        except ValueError as exc:
            problems["monthly_payment_cents"] = capitalized(str(exc))

    car_ids = [share.car_id for share in shares]
    if len(set(car_ids)) < len(car_ids):
        problems["shares"] = "A car can be in the loan only once"
    elif sum(share.principal_cents for share in shares) != principal:
        problems["shares"] = "The shares of the cars must add up to the principal"
    owned = select(Car).where(Car.id.in_(possible_ids(car_ids)), Car.owned_by(user_id))
    cars = {car.id: car for car in db.scalars(owned)}
    for i, share in enumerate(shares):
        car = cars.get(share.car_id)
        if car is None:
            problems[f"shares.{i}.car_id"] = "Not found"
        elif car.stage not in PURCHASED_STAGES:
            problems[f"shares.{i}.car_id"] = (
                f"A car in {car.stage} was not bought, so it cannot be in a loan"
            )

    # An existing loan keeps its payments, so they must still fit.
    if any(payment.date < values["start_date"] for payment in loan.payments):
        problems["start_date"] = "A payment is dated before this. Change or delete it first"
    if any(p.car_id is not None and p.car_id not in car_ids for p in loan.payments):
        problems.setdefault(
            "shares", "A payment was made for a car left out here. Change or delete it first"
        )
    refuse(problems)


def set_loan(loan: Loan, values: dict[str, Any], shares: Iterable[ShareInput]) -> None:
    for field, value in values.items():
        setattr(loan, field, value)
    # Shares of cars that stay are changed in place, so the database never holds a car twice.
    existing = {share.car_id: share for share in loan.shares}
    kept = []
    for share in shares:
        row = existing.get(share.car_id) or LoanShare(car_id=share.car_id)
        row.principal_cents = share.principal_cents
        kept.append(row)
    loan.shares = kept


def check_payment(loan: Loan, date: dt.date, car_id: int | None) -> None:
    problems: dict[str, str] = {}
    if date < loan.start_date:
        problems["date"] = "Must not be before the loan started"
    elif date > dates.today():
        problems["date"] = "Must not be in the future"
    if car_id is not None and car_id not in {share.car_id for share in loan.shares}:
        problems["car_id"] = "Not a car in this loan"
    refuse(problems)


TERMS = (
    "lender",
    "start_date",
    "principal_cents",
    "apr_basis_points",
    "monthly_payment_cents",
    "term_months",
    "first_due_date",
    "fees_cents",
    "notes",
)


def whole_loans(found: Iterable[Loan]) -> list[Loan]:
    """Leave out a loan that was deleted while it was read. A car in a loan cannot be deleted, so
    when one is gone, the loan was deleted before it."""
    return [loan for loan in loans.with_shares(found) if all(share.car for share in loan.shares)]


def load_loans(db: Session, user_id: int) -> list[Loan]:
    query = (
        select(Loan)
        .where(Loan.owned_by(user_id))
        .order_by(Loan.start_date.desc(), Loan.id.desc())
        .options(
            selectinload(Loan.shares).selectinload(LoanShare.car),
            selectinload(Loan.payments),
        )
    )
    return whole_loans(db.scalars(query))


# Loans


@router.get("/loans")
def list_loans(session: CurrentSession, db: Db) -> LoanList:
    """Every loan of the user, with what is owed, due and paid in interest over all of them."""
    today = dates.today()
    summaries = []
    owed = interest_this_year = Fraction(0)
    due_this_month = 0
    for loan in load_loans(db, session.user_id):
        figures = figures_of(loan, today)
        summaries.append(LoanSummary(**summary_of(loan, figures)))
        owed += sum((share.owed for share in figures.status.shares.values()), Fraction(0))
        interest_this_year += sum(
            (
                part.interest
                for split in figures.status.payments
                if split.payment.date.year == today.year
                for part in split.parts.values()
            ),
            Fraction(0),
        )
        due_this_month += figures.overdue_cents
        due = figures.next_due
        if due and (due.date.year, due.date.month) == (today.year, today.month):
            due_this_month += due.amount_cents
    return LoanList(
        loans=summaries,
        owed_cents=round_cents(owed),
        due_this_month_cents=due_this_month,
        interest_paid_this_year_cents=round_cents(interest_this_year),
    )


@router.post("/loans", status_code=status.HTTP_201_CREATED)
def create_loan(body: LoanCreate, session: CurrentSession, db: Db) -> LoanDetail:
    """Add a loan for one or more bought cars. The APR or the monthly payment can be left out."""
    loan = Loan(user_id=session.user_id)
    values = body.model_dump(exclude={"shares"})
    lock_owned(db, Car, [share.car_id for share in body.shares], session.user_id)
    check_loan(db, loan, values, body.shares, session.user_id)
    set_loan(loan, values, body.shares)
    db.add(loan)
    return saved_loan(db, loan)


@router.get("/loans/{loan_id}")
def get_loan(loan_id: int, session: CurrentSession, db: Db) -> LoanDetail:
    """The loan with each car's share and every payment, and how far it is paid off today."""
    loan = get_owned_or_404(db, Loan, loan_id, session.user_id)
    # The payments are read before the shares, so a loan that still has a share has them all.
    loans.payments_of(loan)
    return detail_of(first_or_404(whole_loans([loan])))


@router.patch("/loans/{loan_id}")
def update_loan(loan_id: int, body: LoanUpdate, session: CurrentSession, db: Db) -> LoanDetail:
    """Change the terms or the shares. Payments stay, and every figure is worked out again."""
    shares = body.shares
    # Without new shares the cars need no lock: a car in the loan cannot be deleted, and the loan
    # keeps its cars while it is locked.
    if shares is not None:
        lock_owned(db, Car, [share.car_id for share in shares], session.user_id)
    loan = lock_owned_or_404(db, Loan, loan_id, session.user_id)
    if shares is None:
        shares = [
            ShareInput(car_id=s.car_id, principal_cents=s.principal_cents) for s in loan.shares
        ]
    values = {field: getattr(loan, field) for field in TERMS} | body.model_dump(
        exclude_unset=True, exclude={"shares"}
    )
    check_loan(db, loan, values, shares, session.user_id)
    set_loan(loan, values, shares)
    return saved_loan(db, loan)


@router.delete("/loans/{loan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_loan(loan_id: int, session: CurrentSession, db: Db) -> None:
    """Delete the loan with its shares and payments."""
    db.delete(lock_owned_or_404(db, Loan, loan_id, session.user_id))
    db.commit()


# Payments


def owned_payment(db: Session, payment_id: int, user_id: int) -> LoanPayment:
    """A payment to change or delete, with its loan locked."""
    return lock_child_or_404(db, LoanPayment, payment_id, Loan, LoanPayment.loan_id, user_id)


@router.post("/loans/{loan_id}/payments", status_code=status.HTTP_201_CREATED)
def create_payment(
    loan_id: int, body: PaymentCreate, session: CurrentSession, db: Db
) -> SavedPayment:
    """Record a payment for the whole loan, or for one car. Above the payoff amount it warns."""
    loan = lock_owned_or_404(db, Loan, loan_id, session.user_id)
    date = body.date or dates.today()
    check_payment(loan, date, body.car_id)
    payment = LoanPayment(**body.model_dump() | {"date": date})
    loan.payments.append(payment)
    return saved_payment(db, payment)


@router.patch("/loan-payments/{payment_id}")
def update_payment(
    payment_id: int, body: PaymentUpdate, session: CurrentSession, db: Db
) -> SavedPayment:
    """Change a payment, also an old one. Every later payment is split again."""
    payment = owned_payment(db, payment_id, session.user_id)
    changes = body.model_dump(exclude_unset=True)
    check_payment(
        payment.loan, changes.get("date", payment.date), changes.get("car_id", payment.car_id)
    )
    if payment.sale_stage_change_id is not None and changes.get("car_id", payment.car_id) != (
        payment.car_id
    ):
        refuse({"car_id": "Paid off this car's share when it sold, so it stays with this car"})
    # The owner's figure for a payoff made with a sale, such as the lender's, is the final word.
    if payment.sale_stage_change_id is not None and any(
        field in changes and changes[field] != getattr(payment, field)
        for field in ("date", "amount_cents")
    ):
        payment.changed_by_owner = True
    for field, value in changes.items():
        setattr(payment, field, value)
    return saved_payment(db, payment)


@router.delete("/loan-payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_payment(payment_id: int, session: CurrentSession, db: Db) -> None:
    db.delete(owned_payment(db, payment_id, session.user_id))
    db.commit()
