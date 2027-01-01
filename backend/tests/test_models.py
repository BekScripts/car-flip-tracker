from collections.abc import Callable

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import Base
from app.models import PURCHASED_STAGES, Car, Expense, Stage, StageChange
from tests.factories import (
    SALE_DATE,
    build_car,
    build_expense,
    make_car,
    make_expense,
    make_user,
)


def assert_rejected(db: Session, row: Base, constraint: str) -> None:
    db.add(row)
    with pytest.raises(IntegrityError) as exc_info:
        db.flush()
    assert exc_info.value.orig is not None
    assert exc_info.value.orig.diag.constraint_name == constraint  # type: ignore[attr-defined]
    db.rollback()


# Factories


@pytest.mark.parametrize("stage", list(Stage))
def test_factory_makes_a_valid_car_in_each_stage(db: Session, stage: Stage) -> None:
    car = make_car(db, make_user(db), stage)

    assert car.stage == stage
    assert [change.stage for change in car.stage_changes] == [stage]


def test_factory_makes_a_valid_expense(db: Session) -> None:
    expense = make_expense(db, make_car(db, make_user(db), Stage.REPAIR), is_refund=True)

    assert expense.is_refund
    assert expense.car.expenses == [expense]


def test_only_year_make_and_model_are_required(db: Session) -> None:
    car = Car(user_id=make_user(db).id, year=2009, make="Honda", model="Civic")
    db.add(car)
    db.commit()

    assert car.stage == Stage.BIDDING


# Checks


@pytest.mark.parametrize(
    "column",
    [
        "mileage",
        "max_bid_cents",
        "purchase_price_cents",
        "asking_price_cents",
        "sale_price_cents",
        "lost_sold_for_cents",
    ],
)
def test_car_amounts_cannot_be_negative(db: Session, column: str) -> None:
    car = build_car(make_user(db), Stage.SOLD, **{column: -1})

    assert_rejected(db, car, f"ck_cars_{column.removesuffix('_cents')}_not_negative")


def test_zero_amounts_are_allowed(db: Session) -> None:
    car = make_car(db, make_user(db), Stage.SOLD, purchase_price_cents=0, sale_price_cents=0)

    make_expense(db, car, amount_cents=0)


def test_expense_amount_cannot_be_negative(db: Session) -> None:
    car = make_car(db, make_user(db))

    assert_rejected(db, build_expense(car, amount_cents=-1), "ck_expenses_amount_not_negative")


def test_unknown_stage_is_rejected(db: Session) -> None:
    user = make_user(db)
    assert_rejected(db, build_car(user, "stolen"), "ck_cars_stage_known")

    car = make_car(db, user)
    change = StageChange(car_id=car.id, stage="stolen", date=SALE_DATE)
    assert_rejected(db, change, "ck_stage_changes_stage_known")


def test_unknown_category_is_rejected(db: Session) -> None:
    car = make_car(db, make_user(db))

    assert_rejected(db, build_expense(car, category="lunch"), "ck_expenses_category_known")


def test_unknown_title_type_is_rejected(db: Session) -> None:
    car = build_car(make_user(db), title_type="flood")

    assert_rejected(db, car, "ck_cars_title_type_known")


@pytest.mark.parametrize("missing", ["sale_price_cents", "sale_date"])
def test_sold_car_needs_sale_price_and_date(db: Session, missing: str) -> None:
    car = build_car(make_user(db), Stage.SOLD, **{missing: None})

    assert_rejected(db, car, "ck_cars_sold_has_sale")


@pytest.mark.parametrize("stage", PURCHASED_STAGES)
@pytest.mark.parametrize("missing", ["purchase_price_cents", "purchase_date"])
def test_bought_or_later_car_needs_purchase_price_and_date(
    db: Session, stage: Stage, missing: str
) -> None:
    car = build_car(make_user(db), stage, **{missing: None})

    assert_rejected(db, car, "ck_cars_purchased_has_purchase")


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_bidding_and_lost_cars_need_no_purchase(db: Session, stage: Stage) -> None:
    car = make_car(db, make_user(db), stage)

    assert car.purchase_price_cents is None
    assert car.purchase_date is None


# VIN


@pytest.mark.parametrize(
    "vin",
    [
        "1HGCM82633A004352",  # 17 characters, since 1981
        "3VWFE21C04M000001",
        "124379N123456",  # 13 characters, a 1969 Camaro
        "5F08C123456",  # 11 characters, a 1965 Mustang
        "A1234",
    ],
)
def test_valid_vin_is_accepted(db: Session, vin: str) -> None:
    make_car(db, make_user(db), vin=vin)


@pytest.mark.parametrize(
    "vin",
    [
        "1hgcm82633a004352",  # lower case
        "1HGCM82633A00435",  # 16 characters
        "1HGCM82633A0043521",  # 18 characters
        "1HGCM82633A0043",  # 15 characters
        "1HGCM82633I004352",  # I, O and Q are not used since 1981
        "1HGCM82633O004352",
        "1HGCM82633Q004352",
        "1HGCM 82633A04352",
        "1HGCM-82633A0435",
        "A123",
        "",
    ],
)
def test_invalid_vin_is_rejected(db: Session, vin: str) -> None:
    assert_rejected(db, build_car(make_user(db), vin=vin), "ck_cars_vin_format")


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LISTED])
def test_vin_is_unique_per_user_among_cars_in_progress(db: Session, stage: Stage) -> None:
    vin = "1HGCM82633A004352"
    user = make_user(db)
    make_car(db, user, stage, vin=vin)

    assert_rejected(db, build_car(user, Stage.REPAIR, vin=vin), "uq_cars_user_id_vin")


def test_vin_can_repeat_for_lost_and_sold_cars_and_other_users(db: Session) -> None:
    vin = "1HGCM82633A004352"
    user = make_user(db)
    make_car(db, user, Stage.LOST, vin=vin)
    make_car(db, user, Stage.LOST, vin=vin)
    make_car(db, user, Stage.SOLD, vin=vin)
    make_car(db, user, Stage.SOLD, vin=vin)
    make_car(db, user, Stage.BOUGHT, vin=vin)
    make_car(db, make_user(db), Stage.BOUGHT, vin=vin)

    make_car(db, user)
    make_car(db, user)  # cars without a VIN


def test_sold_car_can_be_bought_again(db: Session) -> None:
    vin = "1HGCM82633A004352"
    user = make_user(db)
    make_car(db, user, Stage.SOLD, vin=vin)

    make_car(db, user, Stage.BIDDING, vin=vin)
    assert_rejected(db, build_car(user, Stage.BOUGHT, vin=vin), "uq_cars_user_id_vin")


# Ownership and timestamps


def test_deleting_a_car_deletes_its_expenses_and_stage_changes(db: Session) -> None:
    car = make_car(db, make_user(db), Stage.REPAIR)
    make_expense(db, car)

    db.delete(car)
    db.commit()

    assert db.scalars(select(Expense)).all() == []
    assert db.scalars(select(StageChange)).all() == []


@pytest.mark.parametrize(
    ("make_row", "column"),
    [
        (lambda db: make_car(db, make_user(db)), "damage_notes"),
        (lambda db: make_expense(db, make_car(db, make_user(db))), "vendor"),
    ],
    ids=["car", "expense"],
)
def test_updated_at_changes_on_update(
    db: Session, make_row: Callable[[Session], Car | Expense], column: str
) -> None:
    row = make_row(db)
    created_at = row.created_at
    assert row.updated_at == created_at

    setattr(row, column, "changed")
    db.commit()
    db.refresh(row)

    assert row.created_at == created_at
    assert row.updated_at > created_at
