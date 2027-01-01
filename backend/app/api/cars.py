"""Cars: add, edit, list, move through stages and delete. The rules are in docs/domain.md."""

import datetime as dt
import re
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.exceptions import RequestValidationError
from pydantic import AfterValidator, BaseModel, ConfigDict, field_validator, model_validator
from sqlalchemy import ColumnElement, Text, cast, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import cars, dates
from app.api.fields import Cents, OptionalText, RecordDate, WithoutInput
from app.api.files import count_files, of_car, remove_after_commit, stored_names
from app.api.ownership import first_or_404, get_owned_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.db import get_db
from app.models import (
    PURCHASED_STAGES,
    VIN_PATTERN,
    Car,
    CarNote,
    Expense,
    Loan,
    LoanShare,
    Offer,
    PaperworkItem,
    Stage,
    StageChange,
    TitleType,
)

router = APIRouter(prefix="/cars", route_class=WithoutInput)

FIRST_YEAR = 1900


def required_text(value: str) -> str:
    value = value.strip()
    if not value:
        raise ValueError("Required")
    return value


def check_year(value: int) -> int:
    # Next year's models go on sale during this year.
    latest = dates.today().year + 1
    if not FIRST_YEAR <= value <= latest:
        raise ValueError(f"Must be from {FIRST_YEAR} to {latest}")
    return value


def clean_vin(value: str | None) -> str | None:
    """Store a VIN in capitals without spaces, the way the database checks it."""
    vin = re.sub(r"\s", "", value or "").upper()
    if not vin:
        return None
    if not re.fullmatch(VIN_PATTERN, vin):
        raise ValueError(
            "Not a VIN: 17 letters and digits without I, O or Q, or 5 to 13 for cars before 1981"
        )
    return vin


RequiredText = Annotated[str, AfterValidator(required_text)]
Year = Annotated[int, AfterValidator(check_year)]
Vin = Annotated[str | None, AfterValidator(clean_vin)]


class CarDetails(BaseModel):
    """What can be set on a car in any stage."""

    model_config = ConfigDict(extra="forbid")

    trim: OptionalText = None
    vin: Vin = None
    color: OptionalText = None
    mileage: Cents | None = None
    body_type: OptionalText = None
    title_type: TitleType | None = None
    auction_source: OptionalText = None
    lot_number: OptionalText = None
    location: OptionalText = None
    link: OptionalText = None
    damage_notes: OptionalText = None
    auction_date: RecordDate | None = None
    max_bid_cents: Cents | None = None
    pickup_deadline: RecordDate | None = None
    asking_price_cents: Cents | None = None
    listed_date: RecordDate | None = None
    listed_where: OptionalText = None

    @model_validator(mode="before")
    @classmethod
    def notes_have_moved(cls, data: Any) -> Any:
        """An app that is still open from before sends the notes with every edit."""
        if isinstance(data, dict) and "notes" in data:
            raise ValueError(
                "Notes now have their own place on the page of the car. Copy what you typed in"
                " Notes, then reload the app"
            )
        return data


class CarCreate(CarDetails):
    year: Year
    make: RequiredText
    model: RequiredText
    stage: Stage = Stage.BIDDING
    purchase_price_cents: Cents | None = None
    purchase_date: RecordDate | None = None
    sale_price_cents: Cents | None = None
    sale_date: RecordDate | None = None
    buyer_name: OptionalText = None

    @field_validator("stage")
    @classmethod
    def not_lost(cls, value: Stage) -> Stage:
        if value == Stage.LOST:
            raise ValueError("A car cannot be added as lost")
        return value


class CarUpdate(CarDetails):
    """Only the fields sent are changed. The stage and the sale have their own endpoints."""

    year: Year | None = None
    make: RequiredText | None = None
    model: RequiredText | None = None
    purchase_price_cents: Cents | None = None
    purchase_date: RecordDate | None = None
    lost_sold_for_cents: Cents | None = None

    @field_validator("year", "make", "model", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


class StageMove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stage: Stage
    # Today when left out.
    date: RecordDate | None = None
    # The winning bid. Required when winning, and only then.
    purchase_price_cents: Cents | None = None
    # Only when moving to listed.
    asking_price_cents: Cents | None = None
    # What the car sold for at the auction, when it was lost and the price is known.
    lost_sold_for_cents: Cents | None = None


class StageChangeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    stage: Stage
    date: dt.date


class CarResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    year: int
    make: str
    model: str
    trim: str | None
    vin: str | None
    color: str | None
    mileage: int | None
    body_type: str | None
    title_type: TitleType | None
    auction_source: str | None
    lot_number: str | None
    location: str | None
    link: str | None
    damage_notes: str | None
    stage: Stage
    # When the car moved to its current stage.
    stage_date: dt.date
    auction_date: dt.date | None
    max_bid_cents: int | None
    purchase_price_cents: int | None
    purchase_date: dt.date | None
    pickup_deadline: dt.date | None
    asking_price_cents: int | None
    listed_date: dt.date | None
    listed_where: str | None
    sale_price_cents: int | None
    sale_date: dt.date | None
    buyer_name: str | None
    lost_sold_for_cents: int | None
    created_at: dt.datetime
    updated_at: dt.datetime


class CarDetailResponse(CarResponse):
    # Oldest first.
    stage_changes: list[StageChangeResponse]


class DeletionResponse(BaseModel):
    """What deleting a car deletes with it."""

    expenses: int
    stage_changes: int
    # The paperwork items that were touched or added, in any stage.
    paperwork_items: int
    # Its offers, in any stage.
    offers: int
    notes: int
    # Its photos, and the files of its expenses.
    files: int
    # Why the car cannot be deleted, as deleting it would say. Empty when it can be.
    refusal: str | None


Db = Annotated[Session, Depends(get_db)]


def refuse(problems: dict[str, str]) -> None:
    """Answer like a failed request validation, so the screen shows each message by its field."""
    if problems:
        raise RequestValidationError(
            [
                {"type": "value_error", "loc": ("body", field), "msg": message}
                for field, message in problems.items()
            ]
        )


VIN_IN_USE = "Another car that is not sold or lost has this VIN."


@contextmanager
def vin_checked(db: Session, vin_in_use: str) -> Iterator[None]:
    """Answer 409 with vin_in_use when the save inside finds another car in progress with the
    same VIN."""
    try:
        yield
    except IntegrityError as exc:
        db.rollback()
        constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
        if constraint == "uq_cars_user_id_vin":
            raise HTTPException(status.HTTP_409_CONFLICT, vin_in_use) from None
        raise


def commit(db: Session, vin_in_use: str = VIN_IN_USE) -> None:
    """Save, with vin_in_use as the message when another car in progress has the same VIN."""
    with vin_checked(db, vin_in_use):
        db.commit()


def save_car(db: Session, car: Car, vin_in_use: str = VIN_IN_USE) -> CarDetailResponse:
    """Save a locked car like commit(), and answer with it as saved.

    The answer is built before the commit lets the car go, because another request can change or
    delete it right after. It is read back in this transaction: updated_at as the database set it,
    and the history in date order, as a move or sale can be dated before the last one. When the
    commit fails, it raises, so no answer says the change was saved.
    """
    with vin_checked(db, vin_in_use):
        db.flush()
    db.expire(car)
    answer = CarDetailResponse.model_validate(car)
    commit(db, vin_in_use)
    return answer


def search(words: str) -> list[ColumnElement[bool]]:
    """Every word must appear in the year, make, model, VIN or lot number, in any case."""
    columns = [cast(Car.year, Text), Car.make, Car.model, Car.vin, Car.lot_number]
    return [
        or_(*(column.icontains(word, autoescape=True) for column in columns))
        for word in words.split()
    ]


@router.get("")
def list_cars(
    session: CurrentSession,
    db: Db,
    stage: Annotated[list[Stage] | None, Query()] = None,
    q: str = "",
) -> list[CarResponse]:
    """The user's cars, the one with the newest activity first. Filter by stages and search text."""
    last_expense = (
        select(func.max(Expense.updated_at)).where(Expense.car_id == Car.id).scalar_subquery()
    )
    query = (
        select(Car)
        .where(Car.owned_by(session.user_id), *search(q))
        # GREATEST skips the NULL of a car without expenses.
        .order_by(func.greatest(Car.updated_at, last_expense).desc(), Car.id.desc())
    )
    if stage:
        query = query.where(Car.stage.in_(stage))
    found = cars.with_stage_changes(db, db.scalars(query))
    return [CarResponse.model_validate(car) for car in found]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_car(body: CarCreate, session: CurrentSession, db: Db) -> CarDetailResponse:
    """Add a car in any stage but lost, with the prices and dates that stage needs."""
    car = Car(user_id=session.user_id, **body.model_dump())
    refuse(cars.field_problems(car))
    own_date = {
        Stage.BOUGHT: car.purchase_date,
        Stage.LISTED: car.listed_date,
        Stage.SOLD: car.sale_date,
    }.get(body.stage)
    car.stage_changes.append(StageChange(stage=car.stage, date=own_date or dates.today()))
    db.add(car)
    commit(db)
    return CarDetailResponse.model_validate(car)


@router.get("/{car_id}")
def get_car(car_id: int, session: CurrentSession, db: Db) -> CarDetailResponse:
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    return CarDetailResponse.model_validate(first_or_404(cars.with_stage_changes(db, [car])))


@router.patch("/{car_id}")
def update_car(car_id: int, body: CarUpdate, session: CurrentSession, db: Db) -> CarDetailResponse:
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(car, field, value)
    refuse(cars.field_problems(car))
    return save_car(db, car)


@router.post("/{car_id}/stage")
def move_car(car_id: int, body: StageMove, session: CurrentSession, db: Db) -> CarDetailResponse:
    """Move a car to another stage and record the change, with what the new stage needs."""
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    try:
        cars.check_move(car.stage, body.stage)
    except cars.MoveRefused as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from None

    winning = car.stage == Stage.BIDDING and body.stage in PURCHASED_STAGES
    problems = {}
    if winning and body.purchase_price_cents is None:
        problems["purchase_price_cents"] = "Required when winning a bid"
    if not winning and body.purchase_price_cents is not None:
        problems["purchase_price_cents"] = "Only when winning a bid"
    if body.stage != Stage.LISTED and body.asking_price_cents is not None:
        problems["asking_price_cents"] = "Only when listing the car"
    if body.stage != Stage.LOST and body.lost_sold_for_cents is not None:
        problems["lost_sold_for_cents"] = "Only when the car was lost"
    refuse(problems)

    date = body.date or dates.today()
    # First, because loading the history saves pending changes, and a VIN conflict must come from
    # save_car() to get its clear message.
    car.stage_changes.append(StageChange(stage=body.stage, date=date))
    if winning:
        car.purchase_price_cents = body.purchase_price_cents
        car.purchase_date = date
    if body.stage == Stage.LISTED:
        car.listed_date = date
        if body.asking_price_cents is not None:
            car.asking_price_cents = body.asking_price_cents
    # Cleared on every other move: a lost car back in bidding is up at a new auction.
    car.lost_sold_for_cents = body.lost_sold_for_cents
    car.stage = body.stage
    return save_car(db, car)


@router.delete("/{car_id}/purchase")
def undo_win(car_id: int, session: CurrentSession, db: Db) -> CarDetailResponse:
    """Move a car won by mistake back to bidding, and clear its purchase, pickup deadline and
    listed date.

    The rest of its details stay, including the maximum bid. Refused while the car has expenses
    or is in a loan, because a car in bidding has neither.
    """
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    if car.stage == Stage.SOLD:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This car is sold. Undo the sale first, then the win."
        )
    if car.stage not in cars.WORKING_STAGES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} was not won, so there is no win to undo.",
        )
    # Everything in the way at once, so the screen does not reveal them one by one.
    refusals = [
        refusal for refusal in [expenses_refusal(car), deletion_refusal(db, car)] if refusal
    ]
    if refusals:
        raise HTTPException(status.HTTP_409_CONFLICT, " ".join(refusals))

    car.stage_changes.append(StageChange(stage=Stage.BIDDING, date=dates.today()))
    car.stage = Stage.BIDDING
    car.purchase_price_cents = car.purchase_date = None
    car.pickup_deadline = car.listed_date = None
    refuse(cars.field_problems(car))
    return save_car(db, car)


def expenses_refusal(car: Car) -> str | None:
    """Expenses belong to a bought car, so they are deleted before its win is undone."""
    count = len(car.expenses)
    if count == 0:
        return None
    if count == 1:
        return "This car has 1 expense. Delete it first."
    return f"This car has {count} expenses. Delete them first."


@router.get("/{car_id}/deletion")
def preview_deletion(car_id: int, session: CurrentSession, db: Db) -> DeletionResponse:
    """What deleting the car would delete with it, so the screen can warn first."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    return DeletionResponse(
        expenses=len(car.expenses),
        stage_changes=len(car.stage_changes),
        paperwork_items=db.execute(
            select(func.count()).where(PaperworkItem.car_id == car.id)
        ).scalar_one(),
        offers=db.execute(select(func.count()).where(Offer.car_id == car.id)).scalar_one(),
        notes=db.execute(select(func.count()).where(CarNote.car_id == car.id)).scalar_one(),
        files=count_files(db, of_car(car.id)),
        refusal=deletion_refusal(db, car),
    )


@router.delete("/{car_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_car(car_id: int, session: CurrentSession, db: Db) -> None:
    """Delete the car with its expenses, stage history, paperwork, offers, notes and files. Not
    while it is in a loan."""
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    refusal = deletion_refusal(db, car)
    if refusal:
        raise HTTPException(status.HTTP_409_CONFLICT, refusal)
    names = stored_names(db, of_car(car.id))
    db.delete(car)
    remove_after_commit(db, names)


def deletion_refusal(db: Session, car: Car) -> str | None:
    """A car in a loan stays, or the loan's figures would silently change."""
    lenders = db.scalars(
        select(Loan.lender)
        .join(Loan.shares)
        .where(LoanShare.car_id == car.id)
        .order_by(Loan.start_date, Loan.id)
    ).all()
    if not lenders:
        return None
    if len(lenders) == 1:
        return f"This car is in a loan with {lenders[0]}. Remove it from the loan first."
    names = ", ".join(lenders[:-1]) + f" and {lenders[-1]}"
    return f"This car is in loans with {names}. Remove it from the loans first."
