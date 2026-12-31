"""How the business is doing, for the home screen. The rules are in "Results" in docs/domain.md."""

from fractions import Fraction

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from app import dates
from app.api.cars import CarResponse, Db
from app.api.security import CurrentSession
from app.cars import with_stage_changes
from app.models import Car, Stage
from app.money import round_cents
from app.results import results_of_cars

router = APIRouter()

# How many of the last sold cars the home screen shows.
RECENTLY_SOLD_LIMIT = 5

# Cars on their way from auction to sale. Lost cars are done, and were never bought.
IN_PROGRESS_STAGES = (Stage.BIDDING, Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED)


class SoldCar(BaseModel):
    car: CarResponse
    # Below 0 is a loss.
    profit_cents: int


class Summary(BaseModel):
    # This year in APP_TIMEZONE. The figures below with "this year" are about cars sold in it.
    year: int
    # The owner's own cash in the bought cars that are not sold yet.
    money_tied_up_cents: int
    profit_cents: int
    cars_sold: int
    # Both empty when no car was sold this year. Rounded half up, to the cent and the day.
    average_profit_cents: int | None
    average_days_held: int | None
    # In the order of the stages, the newest activity first within a stage.
    in_progress: list[CarResponse]
    # The last sold cars, of any year, the latest sale first.
    recently_sold: list[SoldCar]
    # False until the first car is added, so the screen can explain how to start.
    has_cars: bool


@router.get("/summary")
def get_summary(session: CurrentSession, db: Db) -> Summary:
    """Money tied up, this year's profit and sales, the cars in progress and the last ones sold."""
    today = dates.today()
    cars = list(
        db.scalars(
            select(Car)
            .where(Car.owned_by(session.user_id))
            .order_by(Car.updated_at.desc(), Car.id.desc())
        )
    )
    figures = results_of_cars(db, cars, today)
    # Last, so that a car deleted meanwhile is left out with its figures.
    cars = with_stage_changes(db, cars)

    sold = sorted(
        (car for car in cars if car.stage == Stage.SOLD),
        key=lambda car: (car.sale_date, car.id),
        reverse=True,
    )
    sold_this_year = [car for car in sold if car.sale_date and car.sale_date.year == today.year]
    profit = sum(figures[car.id].profit_cents or 0 for car in sold_this_year)
    days = sum(figures[car.id].days_held for car in sold_this_year)
    count = len(sold_this_year)

    return Summary(
        year=today.year,
        money_tied_up_cents=sum(
            figures[car.id].money_tied_up_cents or 0 for car in cars if car.id in figures
        ),
        profit_cents=profit,
        cars_sold=count,
        average_profit_cents=round_cents(Fraction(profit, count)) if count else None,
        average_days_held=round_cents(Fraction(days, count)) if count else None,
        in_progress=[
            CarResponse.model_validate(car)
            for stage in IN_PROGRESS_STAGES
            for car in cars
            if car.stage == stage
        ],
        recently_sold=[
            SoldCar(
                car=CarResponse.model_validate(car),
                profit_cents=figures[car.id].profit_cents or 0,
            )
            for car in sold[:RECENTLY_SOLD_LIMIT]
        ],
        has_cars=bool(cars),
    )
