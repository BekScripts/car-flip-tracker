"""Record, edit and undo the sale of a car, and pay off its loans with it. The rules are in
"Stages" and "Loans" in docs/domain.md.
"""

import datetime as dt
from collections.abc import Collection, Iterable, Sequence

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import cars, dates
from app.api.cars import CarDetailResponse, Db, refuse, save_car
from app.api.fields import Cents, OptionalText, RecordDate
from app.api.ownership import get_owned_or_404, lock_owned, lock_owned_or_404
from app.api.security import CurrentSession
from app.loans import CarPayoff, car_payoffs, loans_of_cars
from app.models import (
    Car,
    Expense,
    ExpenseCategory,
    Loan,
    LoanPayment,
    LoanShare,
    Stage,
    StageChange,
)

router = APIRouter(prefix="/cars")


class SaleCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Without sales tax and tag or title money collected for the state.
    sale_price_cents: Cents
    # Today when left out.
    sale_date: RecordDate | None = None
    buyer_name: OptionalText = None
    # Saved as a selling fees expense, dated the sale date. Edit or delete it like any expense.
    selling_fees_cents: Cents | None = None
    # Also pay off the car's share of each of its loans, dated the sale date. The amounts are the
    # ones GET /cars/{car_id}/payoffs gives for that date.
    pay_off_loans: bool = False


class SaleUpdate(BaseModel):
    """Only the fields sent are changed."""

    model_config = ConfigDict(extra="forbid")

    sale_price_cents: Cents | None = None
    sale_date: RecordDate | None = None
    buyer_name: OptionalText = None

    @field_validator("sale_price_cents", "sale_date", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


class Payoff(BaseModel):
    loan_id: int
    lender: str
    amount_cents: int


class PayoffOnDate(Payoff):
    # Paid toward the car after the date, that would be above the payoff amount once it is paid
    # off then. It would count as loan cost, so a sale dated too early would lower the profit.
    later_overpaid_cents: int


class PayoffList(BaseModel):
    date: dt.date
    # One for each loan the car still owes on, the oldest loan first.
    payoffs: list[PayoffOnDate]
    total_cents: int


class UndoneSale(CarDetailResponse):
    # The payoffs that were recorded with the sale, and are deleted with it.
    deleted_payoffs: list[Payoff]


class DatedPayoff(Payoff):
    date: dt.date


class MovedPayoff(BaseModel):
    loan_id: int
    lender: str
    old_date: dt.date
    old_amount_cents: int
    new_date: dt.date
    new_amount_cents: int
    # As in PayoffOnDate, for the new date.
    later_overpaid_cents: int


class UpdatedSale(CarDetailResponse):
    """What happened to the payoffs recorded with the sale. All empty unless the date changed."""

    moved_payoffs: list[MovedPayoff]
    # No longer needed on the new date, because other payments paid the share off.
    deleted_payoffs: list[DatedPayoff]
    # Left as they are, because the owner changed their date or amount.
    kept_payoffs: list[DatedPayoff]


def dated(payment: LoanPayment) -> DatedPayoff:
    return DatedPayoff(
        loan_id=payment.loan_id,
        lender=payment.loan.lender,
        date=payment.date,
        amount_cents=payment.amount_cents,
    )


def payoffs_on(
    loans: Sequence[Loan], car_id: int, on: dt.date, leave_out: Collection[int] = ()
) -> list[tuple[Loan, CarPayoff]]:
    """What pays off the car's share of each loan on the date, as (loan, payoff)."""
    amounts = car_payoffs(loans, car_id, on, leave_out)
    return [(loan, amounts[loan.id]) for loan in loans if loan.id in amounts]


def check_payoff_date(loans: Iterable[Loan], on: dt.date) -> None:
    """A payoff is a payment, so it is dated within the loan and not after today."""
    problems = {}
    if on > dates.today():
        problems["sale_date"] = "Must not be in the future to pay off the loans with the sale"
    for loan in loans:
        if on < loan.start_date:
            problems["sale_date"] = (
                f"Before the loan with {loan.lender} started, so it cannot be paid off then"
            )
    refuse(problems)


def payoff_payments(db: Session, change: StageChange) -> list[LoanPayment]:
    """The payoffs recorded with a sale, by its move to sold."""
    return list(
        db.scalars(
            select(LoanPayment)
            .where(LoanPayment.sale_stage_change_id == change.id)
            .order_by(LoanPayment.id)
        )
    )


def sale_change(car: Car) -> StageChange:
    """The move to sold of a sold car's sale: the last change made."""
    return max(car.stage_changes, key=lambda change: change.id)


def lock_loans(db: Session, car: Car) -> None:
    """Hold the loans of a locked car, for a route that adds, moves or deletes its payoffs. While
    the car is locked, it gets into no other loan."""
    loan_ids = db.scalars(select(LoanShare.loan_id).where(LoanShare.car_id == car.id)).all()
    lock_owned(db, Loan, loan_ids, car.user_id)


def sold_car(db: Session, car_id: int, user_id: int) -> Car:
    """A sold car to change the sale of, locked with its loans."""
    car = lock_owned_or_404(db, Car, car_id, user_id)
    if car.stage != Stage.SOLD:
        raise HTTPException(status.HTTP_409_CONFLICT, "The car is not sold.")
    lock_loans(db, car)
    return car


@router.get("/{car_id}/payoffs")
def get_payoffs(
    car_id: int, session: CurrentSession, db: Db, date: RecordDate | None = None
) -> PayoffList:
    """What pays off the car's loans on a date, today when left out, such as before a sale."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    on = date or dates.today()
    payoffs = [
        PayoffOnDate(
            loan_id=loan.id,
            lender=loan.lender,
            amount_cents=payoff.cents,
            later_overpaid_cents=payoff.later_overpaid_cents,
        )
        for loan, payoff in payoffs_on(loans_of_cars(db, [car.id]), car.id, on)
    ]
    return PayoffList(
        date=on, payoffs=payoffs, total_cents=sum(payoff.amount_cents for payoff in payoffs)
    )


@router.post("/{car_id}/sale")
def record_sale(
    car_id: int, body: SaleCreate, session: CurrentSession, db: Db
) -> CarDetailResponse:
    """Sell a bought car, in any stage from bought to listed, and move it to sold.

    With pay_off_loans, the car's share of each loan is paid off on the sale date, in the same
    transaction.
    """
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    if car.stage == Stage.SOLD:
        raise HTTPException(status.HTTP_409_CONFLICT, "The car is already sold. Edit the sale.")
    if car.stage not in cars.WORKING_STAGES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} cannot be sold, because it was not bought.",
        )

    if body.pay_off_loans:
        lock_loans(db, car)
    sale_date = body.sale_date or dates.today()
    change = StageChange(stage=Stage.SOLD, date=sale_date)
    car.stage_changes.append(change)
    car.stage = Stage.SOLD
    car.sale_price_cents = body.sale_price_cents
    car.sale_date = sale_date
    car.buyer_name = body.buyer_name
    refuse(cars.field_problems(car))
    if body.pay_off_loans:
        # Without saving the sale first, so a refused payoff leaves nothing behind.
        with db.no_autoflush:
            payoffs = payoffs_on(loans_of_cars(db, [car.id]), car.id, sale_date)
        check_payoff_date([loan for loan, _ in payoffs], sale_date)
        for loan, payoff in payoffs:
            loan.payments.append(
                LoanPayment(
                    date=sale_date,
                    amount_cents=payoff.cents,
                    car_id=car.id,
                    sale_stage_change=change,
                )
            )
    if body.selling_fees_cents:
        car.expenses.append(
            Expense(
                date=sale_date,
                category=ExpenseCategory.SELLING_FEES,
                amount_cents=body.selling_fees_cents,
            )
        )
    return save_car(db, car)


@router.patch("/{car_id}/sale")
def update_sale(car_id: int, body: SaleUpdate, session: CurrentSession, db: Db) -> UpdatedSale:
    """Change the price, date or buyer. A new date moves the change to sold along with it.

    It also moves the payoffs recorded with the sale to the new date, at the payoff amount of that
    date, after the payments already on that day. A payoff that is no longer needed there, because
    other payments paid the share off, is deleted. One whose date or amount the owner changed
    stays as it is. The answer lists all three, and what a moved payoff makes later payments
    overpay.
    """
    car = sold_car(db, car_id, session.user_id)
    change = sale_change(car)
    linked = payoff_payments(db, change)
    old_date = car.sale_date
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(car, field, value)
    refuse(cars.field_problems(car))
    change.date = car.sale_date
    moved: list[MovedPayoff] = []
    deleted: list[DatedPayoff] = []
    kept: list[DatedPayoff] = []
    if car.sale_date != old_date:
        kept = [dated(payment) for payment in linked if payment.changed_by_owner]
        to_move = [payment for payment in linked if not payment.changed_by_owner]
        with db.no_autoflush:
            amounts = {
                loan.id: payoff
                for loan, payoff in payoffs_on(
                    loans_of_cars(db, [car.id]),
                    car.id,
                    change.date,
                    leave_out={payment.id for payment in to_move},
                )
            }
        # Without a payoff to move, the new date is any sale date, as when recording the sale.
        if to_move:
            check_payoff_date([payment.loan for payment in to_move], change.date)
        for payment in to_move:
            db.delete(payment)
            if payment.loan_id not in amounts:
                deleted.append(dated(payment))
                continue
            # A new row, so it comes after the payments already on its new day, as it did when it
            # was first recorded. That is what its amount was worked out for.
            payment.loan.payments.append(
                LoanPayment(
                    date=change.date,
                    amount_cents=amounts[payment.loan_id].cents,
                    car_id=car.id,
                    notes=payment.notes,
                    sale_stage_change=change,
                )
            )
            moved.append(
                MovedPayoff(
                    loan_id=payment.loan_id,
                    lender=payment.loan.lender,
                    old_date=payment.date,
                    old_amount_cents=payment.amount_cents,
                    new_date=change.date,
                    new_amount_cents=amounts[payment.loan_id].cents,
                    later_overpaid_cents=amounts[payment.loan_id].later_overpaid_cents,
                )
            )
    return UpdatedSale(
        **save_car(db, car).model_dump(),
        moved_payoffs=moved,
        deleted_payoffs=deleted,
        kept_payoffs=kept,
    )


@router.delete("/{car_id}/sale")
def undo_sale(car_id: int, session: CurrentSession, db: Db) -> UndoneSale:
    """Move a sold car back to listed and clear its sale. Its expenses stay.

    The payoffs recorded with the sale are deleted, and the answer lists them.
    """
    car = sold_car(db, car_id, session.user_id)
    deleted = payoff_payments(db, sale_change(car))
    deleted_payoffs = [
        Payoff(
            loan_id=payment.loan_id, lender=payment.loan.lender, amount_cents=payment.amount_cents
        )
        for payment in deleted
    ]
    for payment in deleted:
        db.delete(payment)
    today = dates.today()
    # First, because loading the history saves pending changes, and a VIN conflict must come from
    # save_car() to get its clear message.
    car.stage_changes.append(StageChange(stage=Stage.LISTED, date=today))
    car.stage = Stage.LISTED
    car.sale_price_cents = car.sale_date = car.buyer_name = None
    car.listed_date = car.listed_date or today
    saved = save_car(
        db,
        car,
        vin_in_use="Another car that is not sold or lost has this VIN, so this sale cannot be"
        " undone. Sell, delete or change the VIN of the other car first.",
    )
    return UndoneSale(**saved.model_dump(), deleted_payoffs=deleted_payoffs)
