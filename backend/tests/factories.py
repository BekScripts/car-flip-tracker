"""Test rows with sensible defaults. make_ functions commit, so API requests can see the rows."""

import datetime as dt
from itertools import count
from typing import Any

from argon2 import PasswordHasher
from sqlalchemy.orm import Session

from app.models import PURCHASED_STAGES, Car, Expense, ExpenseCategory, Stage, StageChange, User
from tests.conftest import PASSWORD

AUCTION_DATE = dt.date(2026, 3, 2)
PURCHASE_DATE = dt.date(2026, 3, 3)
SALE_DATE = dt.date(2026, 5, 15)

_numbers = count(1)
# Hashed once, because hashing is slow on purpose. Every user can log in with PASSWORD.
_password_hash = PasswordHasher().hash(PASSWORD)


def make_user(db: Session, email: str | None = None) -> User:
    user = User(email=email or f"user{next(_numbers)}@example.com", password_hash=_password_hash)
    db.add(user)
    db.commit()
    return user


def build_car(user: User, stage: str = Stage.BIDDING, **fields: Any) -> Car:
    """An unsaved car with what its stage needs. Fields replace the defaults."""
    values: dict[str, Any] = {
        "year": 2018,
        "make": "Toyota",
        "model": "Camry",
        "stage": stage,
        "auction_date": AUCTION_DATE,
    }
    if stage in PURCHASED_STAGES:
        values |= {"purchase_price_cents": 850_000, "purchase_date": PURCHASE_DATE}
    if stage == Stage.SOLD:
        values |= {"sale_price_cents": 1_250_000, "sale_date": SALE_DATE}
    return Car(user_id=user.id, **(values | fields))


def make_car(db: Session, user: User, stage: str = Stage.BIDDING, **fields: Any) -> Car:
    """A saved car, with a stage change to its current stage."""
    car = build_car(user, stage, **fields)
    changed_on = car.sale_date or car.purchase_date or car.auction_date or AUCTION_DATE
    car.stage_changes.append(StageChange(stage=stage, date=changed_on))
    db.add(car)
    db.commit()
    return car


def build_expense(car: Car, **fields: Any) -> Expense:
    """An unsaved expense. Fields replace the defaults."""
    values: dict[str, Any] = {
        "date": PURCHASE_DATE,
        "category": ExpenseCategory.PARTS,
        "description": "Front bumper",
        "amount_cents": 23_450,
    }
    return Expense(car_id=car.id, **(values | fields))


def make_expense(db: Session, car: Car, **fields: Any) -> Expense:
    expense = build_expense(car, **fields)
    db.add(expense)
    db.commit()
    return expense
