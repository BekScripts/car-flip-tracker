"""What a car cost and what it earned, for the car page. The math is in app/results.py."""

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel

from app import dates
from app.api.cars import Db
from app.api.ownership import get_owned_or_404
from app.api.security import CurrentSession
from app.models import Car
from app.money import round_cents
from app.results import CostGroup, has_results, results_of_cars

router = APIRouter(prefix="/cars")


class CostGroupTotal(BaseModel):
    group: CostGroup
    total_cents: int


class ResultsResponse(BaseModel):
    total_cost_cents: int
    # Every group, in a fixed order. They add up to the total cost.
    cost_groups: list[CostGroupTotal]
    break_even_cents: int
    # To the sale date, or to today while unsold.
    days_held: int
    # Only once sold. Below 0 is a loss.
    profit_cents: int | None
    # Profit / total cost in basis points: 1250 is 12.5%. Empty while unsold or when the cost is 0.
    return_basis_points: int | None
    # Only while unsold: the owner's own cash in the car.
    money_tied_up_cents: int | None
    # Only once sold: the sale price less the expenses and loan payments dated from the sale date
    # on, and what is still owed on the car's loans. Minus the money tied up just before the sale,
    # it is the profit.
    cash_left_cents: int | None


@router.get("/{car_id}/results")
def get_results(car_id: int, session: CurrentSession, db: Db) -> ResultsResponse:
    """The figures of a bought car, sold or not, with the cost and cash of its loans."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    if not has_results(car):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} has no costs or results, because it was not bought.",
        )
    result = results_of_cars(db, [car], dates.today())[car.id]
    return ResultsResponse(
        total_cost_cents=result.total_cost_cents,
        cost_groups=[
            CostGroupTotal(group=group, total_cents=cents)
            for group, cents in result.cost_by_group.items()
        ],
        break_even_cents=result.break_even_cents,
        days_held=result.days_held,
        profit_cents=result.profit_cents,
        # Rounded half up, like money.
        return_basis_points=None
        if result.return_on_cost is None
        else round_cents(result.return_on_cost * 10_000),
        money_tied_up_cents=result.money_tied_up_cents,
        cash_left_cents=result.cash_left_cents,
    )
