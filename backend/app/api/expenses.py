"""Expenses and refunds of a car. The rules are in "Costs of a car" in docs/domain.md."""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import dates
from app.api.fields import Cents, OptionalText, RecordDate
from app.api.ownership import get_owned_or_404, lock_child_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.db import get_db
from app.models import Car, Expense, ExpenseCategory, Stage

router = APIRouter()

# How many suggestions of each kind to return, the most recently used first.
SUGGESTION_LIMIT = 200


class ExpenseCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Today when left out.
    date: RecordDate | None = None
    category: ExpenseCategory
    description: OptionalText = None
    vendor: OptionalText = None
    amount_cents: Cents
    # A refund, such as a part sold off the car, lowers the car's cost. Its amount is positive.
    is_refund: bool = False


class ExpenseUpdate(BaseModel):
    """Only the fields sent are changed."""

    model_config = ConfigDict(extra="forbid")

    date: RecordDate | None = None
    category: ExpenseCategory | None = None
    description: OptionalText = None
    vendor: OptionalText = None
    amount_cents: Cents | None = None
    is_refund: bool | None = None

    @field_validator("date", "category", "amount_cents", "is_refund", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


class ExpenseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    car_id: int
    date: dt.date
    category: ExpenseCategory
    description: str | None
    vendor: str | None
    amount_cents: int
    is_refund: bool
    created_at: dt.datetime
    updated_at: dt.datetime


class CategoryTotal(BaseModel):
    category: ExpenseCategory
    # Expenses minus refunds. Below zero when more came back than was spent.
    total_cents: int


class ExpenseList(BaseModel):
    # Newest first.
    expenses: list[ExpenseResponse]
    # Only the categories the car has expenses or refunds in, in the order of docs/domain.md.
    categories: list[CategoryTotal]
    spent_cents: int
    refunded_cents: int
    # Spent minus refunded. The category totals add up to it.
    total_cents: int


class Suggestions(BaseModel):
    """What was typed before, the most recently used first."""

    vendors: list[str]
    descriptions: list[str]


Db = Annotated[Session, Depends(get_db)]


def signed_cents(expense: Expense) -> int:
    return -expense.amount_cents if expense.is_refund else expense.amount_cents


def list_of(expenses: list[Expense]) -> ExpenseList:
    by_category = {category: 0 for category in ExpenseCategory}
    used: set[str] = set()
    for expense in expenses:
        by_category[ExpenseCategory(expense.category)] += signed_cents(expense)
        used.add(expense.category)
    refunded = sum(expense.amount_cents for expense in expenses if expense.is_refund)
    spent = sum(expense.amount_cents for expense in expenses if not expense.is_refund)
    return ExpenseList(
        expenses=[
            ExpenseResponse.model_validate(expense)
            for expense in sorted(expenses, key=lambda e: (e.date, e.id), reverse=True)
        ],
        categories=[
            CategoryTotal(category=category, total_cents=total)
            for category, total in by_category.items()
            if category in used
        ],
        spent_cents=spent,
        refunded_cents=refunded,
        total_cents=spent - refunded,
    )


def check_car_takes_expenses(car: Car) -> None:
    if car.stage in (Stage.BIDDING, Stage.LOST):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} has no expenses, because it was not bought."
            " Its costs are overhead.",
        )


def owned_expense(db: Session, expense_id: int, user_id: int) -> Expense:
    """An expense to change or delete, with its car locked."""
    return lock_child_or_404(db, Expense, expense_id, Car, Expense.car_id, user_id)


def save(db: Session, expense: Expense) -> ExpenseResponse:
    """The answer is built before the commit lets the car go, as in save_car()."""
    db.flush()
    answer = ExpenseResponse.model_validate(expense)
    db.commit()
    return answer


@router.get("/cars/{car_id}/expenses")
def list_expenses(car_id: int, session: CurrentSession, db: Db) -> ExpenseList:
    """A car's expenses and refunds, with totals per category and overall."""
    return list_of(get_owned_or_404(db, Car, car_id, session.user_id).expenses)


@router.post("/cars/{car_id}/expenses", status_code=status.HTTP_201_CREATED)
def create_expense(
    car_id: int, body: ExpenseCreate, session: CurrentSession, db: Db
) -> ExpenseResponse:
    """Add an expense or refund. Sold cars take them too, because late bills happen."""
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    check_car_takes_expenses(car)
    expense = Expense(car_id=car.id, **body.model_dump() | {"date": body.date or dates.today()})
    db.add(expense)
    return save(db, expense)


@router.get("/expenses/suggestions")
def suggestions(session: CurrentSession, db: Db) -> Suggestions:
    """Vendors and descriptions the user typed before, for suggestions while typing."""

    def used(column: str) -> list[str]:
        value = getattr(Expense, column)
        return list(
            db.scalars(
                select(value)
                .join(Expense.car)
                .where(Car.owned_by(session.user_id), value.is_not(None))
                .group_by(value)
                .order_by(func.max(Expense.updated_at).desc(), value)
                .limit(SUGGESTION_LIMIT)
            )
        )

    return Suggestions(vendors=used("vendor"), descriptions=used("description"))


@router.patch("/expenses/{expense_id}")
def update_expense(
    expense_id: int, body: ExpenseUpdate, session: CurrentSession, db: Db
) -> ExpenseResponse:
    expense = owned_expense(db, expense_id, session.user_id)
    check_car_takes_expenses(expense.car)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(expense, field, value)
    return save(db, expense)


@router.delete("/expenses/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(expense_id: int, session: CurrentSession, db: Db) -> None:
    db.delete(owned_expense(db, expense_id, session.user_id))
    db.commit()
