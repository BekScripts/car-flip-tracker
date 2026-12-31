"""The business reports: every figure for a year or all time. The rules are in "Reports" in
docs/domain.md, and the math in app/reports.py."""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Query
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel
from sqlalchemy import select

from app import dates, overhead, reports
from app.api.cars import Db
from app.api.export import car_name
from app.api.overhead import schedule_of, users_overhead
from app.api.results import CostGroupTotal
from app.api.security import CurrentSession
from app.cars import with_stage_changes
from app.models import Car, OverheadCategory, Stage
from app.results import CarResults, results_of_cars

router = APIRouter(prefix="/reports")


class Totals(BaseModel):
    # The sale prices of the cars sold.
    revenue_cents: int
    total_cost_cents: int
    # Of the cars sold. Below 0 is a loss.
    profit_cents: int
    # Paid up to today.
    overhead_cents: int
    # Profit - overhead.
    business_profit_cents: int
    cars_sold: int
    # Empty without cars. Rounded half up, to the cent and the day.
    average_profit_cents: int | None
    average_days_held: int | None
    # Profit / total cost in basis points: 1250 is 12.5%. Empty when the total cost is 0.
    return_basis_points: int | None


class Period(BaseModel):
    """A month of the year, or a whole year of all time, when the month is empty."""

    year: int
    month: int | None
    cars_sold: int
    profit_cents: int
    overhead_cents: int
    business_profit_cents: int


class ReportCar(BaseModel):
    id: int
    # Year, make, model and trim.
    name: str
    sale_date: dt.date
    total_cost_cents: int
    profit_cents: int
    return_basis_points: int | None


class Group(BaseModel):
    """The cars sold of one make or auction source. The return is the group's total profit / its
    total cost, not the average of the cars' returns."""

    # As on the car sold last. Empty for the cars without an auction source.
    name: str
    cars_sold: int
    profit_cents: int
    average_profit_cents: int | None
    return_basis_points: int | None
    average_days_held: int | None


class Bids(BaseModel):
    won: int
    lost: int
    # Won / (won + lost) in basis points. Empty without any.
    win_rate_basis_points: int | None
    # For lost bids: the average of the final price minus the maximum bid, over the
    # above_max_bid_cars lost cars that have both.
    average_above_max_bid_cents: int | None
    above_max_bid_cars: int


class ReportResponse(BaseModel):
    # Empty for all time.
    year: int | None
    totals: Totals
    # The 12 months of the year, or each year of all time, oldest first. Months without anything
    # are there too, with 0.
    periods: list[Period]
    # Each sold car, the best profit first, and on a tie the later sale.
    cars: list[ReportCar]
    # Most cars first, then by name.
    makes: list[Group]
    auction_sources: list[Group]
    # Every group, in a fixed order. They add up to the total cost.
    cost_groups: list[CostGroupTotal]
    bids: Bids
    # The years to choose from, oldest first, up to this year.
    years: list[int]


@router.get("")
def get_report(
    session: CurrentSession,
    db: Db,
    year: Annotated[int | None, Query(ge=1900, le=9999)] = None,
    all_time: bool = False,
) -> ReportResponse:
    """The figures of the cars sold in a year, this year when left out, or of all time.

    Overhead counts up to today in APP_TIMEZONE, and loans still open on today's date.
    """
    if all_time and year is not None:
        raise RequestValidationError(
            [
                {
                    "type": "value_error",
                    "loc": ("query", "all_time"),
                    "msg": "Choose a year or all time, not both",
                }
            ]
        )
    today = dates.today()
    cars = list(
        db.scalars(
            select(Car)
            # A car still in bidding has no sale and no bid result yet.
            .where(Car.owned_by(session.user_id), Car.stage != Stage.BIDDING)
        )
    )
    figures = results_of_cars(db, [car for car in cars if car.stage == Stage.SOLD], today)
    payments = [
        payment
        for row in users_overhead(db, session.user_id)
        for payment in overhead.payments(
            row.id, OverheadCategory(row.category), schedule_of(row), today
        )
    ]
    # Last, so that a car deleted meanwhile is left out with its figures.
    cars = with_stage_changes(db, cars)
    report = reports.report(
        [sold_car(car, figures[car.id]) for car in cars if car.stage == Stage.SOLD],
        payments,
        [result for car in cars if (result := reports.bid_result(car)) is not None],
        None if all_time else year or today.year,
        today,
    )
    return ReportResponse(
        year=report.year,
        totals=Totals(**vars(report.totals)),
        periods=[Period(**vars(each)) for each in report.periods],
        cars=[ReportCar(**vars(line)) for line in report.cars],
        makes=[Group(**vars(group)) for group in report.makes],
        auction_sources=[Group(**vars(group)) for group in report.auction_sources],
        cost_groups=[
            CostGroupTotal(group=group, total_cents=cents)
            for group, cents in report.cost_groups.items()
        ],
        bids=Bids(**vars(report.bids)),
        years=report.years,
    )


def sold_car(car: Car, result: CarResults) -> reports.SoldCar:
    # The database makes sure a sold car has its sale.
    assert car.sale_date is not None and car.sale_price_cents is not None
    return reports.SoldCar(
        id=car.id,
        name=car_name(car),
        make=car.make,
        auction_source=car.auction_source,
        sale_date=car.sale_date,
        sale_price_cents=car.sale_price_cents,
        results=result,
    )
