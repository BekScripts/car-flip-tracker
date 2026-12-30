"""Record, edit and undo the sale of a car. The rules are in "Stages" in docs/domain.md."""

import datetime as dt

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy.orm import Session

from app import cars, dates
from app.api.cars import CarDetailResponse, Db, commit, refuse
from app.api.fields import Cents, OptionalText
from app.api.ownership import get_owned_or_404
from app.api.security import CurrentSession
from app.models import Car, Expense, ExpenseCategory, Stage, StageChange

router = APIRouter(prefix="/cars")


class SaleCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Without sales tax and tag or title money collected for the state.
    sale_price_cents: Cents
    # Today when left out.
    sale_date: dt.date | None = None
    buyer_name: OptionalText = None
    # Saved as a selling fees expense, dated the sale date. Edit or delete it like any expense.
    selling_fees_cents: Cents | None = None


class SaleUpdate(BaseModel):
    """Only the fields sent are changed."""

    model_config = ConfigDict(extra="forbid")

    sale_price_cents: Cents | None = None
    sale_date: dt.date | None = None
    buyer_name: OptionalText = None

    @field_validator("sale_price_cents", "sale_date", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


def sold_car(db: Session, car_id: int, user_id: int) -> Car:
    car = get_owned_or_404(db, Car, car_id, user_id)
    if car.stage != Stage.SOLD:
        raise HTTPException(status.HTTP_409_CONFLICT, "The car is not sold.")
    return car


@router.post("/{car_id}/sale")
def record_sale(
    car_id: int, body: SaleCreate, session: CurrentSession, db: Db
) -> CarDetailResponse:
    """Sell a bought car, in any stage from bought to listed, and move it to sold."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    if car.stage == Stage.SOLD:
        raise HTTPException(status.HTTP_409_CONFLICT, "The car is already sold. Edit the sale.")
    if car.stage not in cars.WORKING_STAGES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} cannot be sold, because it was not bought.",
        )

    sale_date = body.sale_date or dates.today()
    car.stage_changes.append(StageChange(stage=Stage.SOLD, date=sale_date))
    car.stage = Stage.SOLD
    car.sale_price_cents = body.sale_price_cents
    car.sale_date = sale_date
    car.buyer_name = body.buyer_name
    refuse(cars.field_problems(car))
    if body.selling_fees_cents:
        car.expenses.append(
            Expense(
                date=sale_date,
                category=ExpenseCategory.SELLING_FEES,
                amount_cents=body.selling_fees_cents,
            )
        )
    commit(db)
    # The sale can be dated before the last move, so load the history again in date order.
    db.refresh(car, ["stage_changes"])
    return CarDetailResponse.model_validate(car)


@router.patch("/{car_id}/sale")
def update_sale(
    car_id: int, body: SaleUpdate, session: CurrentSession, db: Db
) -> CarDetailResponse:
    """Change the price, date or buyer. A new date moves the change to sold along with it."""
    car = sold_car(db, car_id, session.user_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(car, field, value)
    refuse(cars.field_problems(car))
    # The last change made is the move to sold.
    max(car.stage_changes, key=lambda change: change.id).date = car.sale_date
    commit(db)
    db.refresh(car, ["stage_changes"])
    return CarDetailResponse.model_validate(car)


@router.delete("/{car_id}/sale")
def undo_sale(car_id: int, session: CurrentSession, db: Db) -> CarDetailResponse:
    """Move a sold car back to listed and clear its sale. Its expenses stay."""
    car = sold_car(db, car_id, session.user_id)
    today = dates.today()
    # First, because loading the history saves pending changes, and a VIN conflict must come from
    # commit() to get its clear message.
    car.stage_changes.append(StageChange(stage=Stage.LISTED, date=today))
    car.stage = Stage.LISTED
    car.sale_price_cents = car.sale_date = car.buyer_name = None
    car.listed_date = car.listed_date or today
    commit(
        db,
        vin_in_use="Another car that is not sold or lost has this VIN, so this sale cannot be"
        " undone. Sell, delete or change the VIN of the other car first.",
    )
    db.refresh(car, ["stage_changes"])
    return CarDetailResponse.model_validate(car)
