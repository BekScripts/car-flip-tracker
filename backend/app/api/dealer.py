"""The 12-month car count and the user's dealer license. The rules are in "Dealer count" in
docs/domain.md, and the math is in app/dealer.py.

Only dates and a count: the screens decide what to show with them.
"""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, status
from pydantic import AfterValidator, BaseModel, ConfigDict, field_validator
from sqlalchemy import or_, select

from app import dates, dealer
from app.api.cars import Db, required_text
from app.api.export import car_name
from app.api.security import CurrentSession
from app.loans import add_months
from app.models import PURCHASED_STAGES, Car, DealerLicense, Stage
from app.models.dealer import MAX_NUMBER_LENGTH

router = APIRouter()

# A date typed with a two-digit year, such as 0026, is refused, as for loans.
EARLIEST_EXPIRY = dt.date(2000, 1, 1)
LATEST_EXPIRY_YEARS = 10


# The count


class CountedRecordResponse(BaseModel):
    """A record of the car. Its dates are empty when it has none: a purchase date until bought, a
    sale date until sold. Each date in the 12 months says so."""

    id: int
    name: str
    purchase_date: dt.date | None
    sale_date: dt.date | None
    purchase_in_period: bool
    sale_in_period: bool


class CountedCarResponse(BaseModel):
    # Empty for a record without a VIN, which is its own car.
    vin: str | None
    # A car sold and bought again has several. The latest date first.
    records: list[CountedRecordResponse]


class DealerCountResponse(BaseModel):
    # Today in APP_TIMEZONE.
    today: dt.date
    # The same day a year ago, or February 28 from February 29. It counts, like today.
    first_day: dt.date
    # The number of different cars bought or sold from the first day to today.
    count: int
    # One for each, the latest date first.
    cars: list[CountedCarResponse]


def record_of(car: Car) -> dealer.Record:
    """The car with only the dates that stand in its stage."""
    return dealer.Record(
        id=car.id,
        name=car_name(car),
        vin=car.vin,
        purchase_date=car.purchase_date if car.stage in PURCHASED_STAGES else None,
        sale_date=car.sale_date if car.stage == Stage.SOLD else None,
    )


@router.get("/dealer-count")
def get_count(session: CurrentSession, db: Db) -> DealerCountResponse:
    """The different cars bought or sold in the last 12 months, told apart by VIN."""
    today = dates.today()
    first_day = dealer.first_day(today)
    cars = db.scalars(
        select(Car).where(
            Car.owned_by(session.user_id),
            Car.stage.in_(PURCHASED_STAGES),
            or_(Car.purchase_date >= first_day, Car.sale_date >= first_day),
        )
    )
    counted = dealer.count([record_of(car) for car in cars], today)
    return DealerCountResponse(
        today=counted.today,
        first_day=counted.first_day,
        count=len(counted.cars),
        cars=[
            CountedCarResponse(
                vin=car.vin,
                records=[
                    CountedRecordResponse(
                        id=row.record.id,
                        name=row.record.name,
                        purchase_date=row.record.purchase_date,
                        sale_date=row.record.sale_date,
                        purchase_in_period=row.purchase_in_period,
                        sale_in_period=row.sale_in_period,
                    )
                    for row in car.records
                ],
            )
            for car in counted.cars
        ],
    )


# The license


def check_number(value: str) -> str:
    value = required_text(value)
    if len(value) > MAX_NUMBER_LENGTH:
        raise ValueError(f"At most {MAX_NUMBER_LENGTH} characters")
    return value


class LicenseBody(BaseModel):
    """Both are required to save."""

    model_config = ConfigDict(extra="forbid")

    # As typed, without spaces around it.
    number: Annotated[str, AfterValidator(check_number)]
    # A past one is allowed.
    expiry_date: dt.date

    @field_validator("expiry_date")
    @classmethod
    def check_expiry(cls, value: dt.date) -> dt.date:
        latest = add_months(dates.today(), 12 * LATEST_EXPIRY_YEARS)
        if not EARLIEST_EXPIRY <= value <= latest:
            raise ValueError(f"Must be from {EARLIEST_EXPIRY.year} to {latest.isoformat()}")
        return value


class LicenseResponse(BaseModel):
    # Both empty without a license.
    number: str | None
    expiry_date: dt.date | None


NO_LICENSE = LicenseResponse(number=None, expiry_date=None)


@router.get("/dealer-license")
def get_license(session: CurrentSession, db: Db) -> LicenseResponse:
    row = db.get(DealerLicense, session.user_id)
    return NO_LICENSE if row is None else LicenseResponse.model_validate(row, from_attributes=True)


@router.put("/dealer-license")
def set_license(body: LicenseBody, session: CurrentSession, db: Db) -> LicenseResponse:
    """Saves the license, or replaces the one saved."""
    row = db.get(DealerLicense, session.user_id) or DealerLicense(user_id=session.user_id)
    row.number = body.number
    row.expiry_date = body.expiry_date
    db.add(row)
    db.commit()
    return LicenseResponse.model_validate(row, from_attributes=True)


@router.delete("/dealer-license", status_code=status.HTTP_204_NO_CONTENT)
def delete_license(session: CurrentSession, db: Db) -> None:
    """Without a license, there is nothing to delete, and that is fine too."""
    row = db.get(DealerLicense, session.user_id)
    if row is not None:
        db.delete(row)
        db.commit()
