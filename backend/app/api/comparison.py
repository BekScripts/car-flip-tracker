"""Plan vs. actual costs: where a car's estimates were off. The rules are at the end of "Bids" in
docs/domain.md, and the math is in app/comparison.py."""

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select

from app import bids, comparison, dates
from app.api.bids import EstimatesBody, estimate_of
from app.api.cars import Db
from app.api.ownership import get_owned_or_404
from app.api.security import CurrentSession
from app.models import BidEstimate, Car, Stage
from app.results import CostGroup, has_results, results_of_cars

router = APIRouter()


class GroupComparisonResponse(BaseModel):
    # auction_fees, shipping, repairs, selling and other, in this order.
    group: CostGroup
    # The three below are empty without saved estimates.
    estimate_cents: int | None
    actual_cents: int
    # Actual - estimate. Below 0 is under the estimate.
    difference_cents: int | None
    # The actual cost is above the estimate. The same amount is not over.
    over: bool | None


class ComparisonResponse(BaseModel):
    # False while the car has no saved estimates, only the user's defaults. Then the groups have
    # their actual amounts, and nothing is compared.
    saved_estimates: bool
    groups: list[GroupComparisonResponse]
    # Actual amounts only.
    purchase_price_cents: int
    loan_cost_cents: int
    # Empty without saved estimates, or until it is known.
    expected_sale_price_cents: int | None
    # Only once sold. The difference is sale price - expected sale price.
    sale_price_cents: int | None
    sale_price_difference_cents: int | None
    # The expected profit at the price paid, without loan cost. Needs the expected sale price.
    planned_profit_cents: int | None
    # Only once sold. The difference is profit - planned profit.
    profit_cents: int | None
    profit_difference_cents: int | None
    # Only while unsold, and with an expected sale price.
    expected_profit_cents: int | None


class RepairsResponse(BaseModel):
    # Both empty while fewer than 3 cars count. Actual - estimated repairs per car.
    average_difference_cents: int | None
    # The total difference / the total of the estimates: 1250 is 12.5%.
    share_basis_points: int | None
    # The sold cars with saved estimates whose repair estimate is above 0.
    cars: int


def saved_estimates(row: BidEstimate | None) -> tuple[bids.Estimates | None, int | None]:
    """The saved estimates and the expected sale price, which may not be known."""
    if row is None:
        return None, None
    body = EstimatesBody.model_validate(row)
    fields = body.model_dump(include=set(EstimatesBody.model_fields))
    # Not used by the comparison, which takes the expected sale price on its own.
    fields["expected_sale_price_cents"] = 0
    return bids.Estimates(**fields), body.expected_sale_price_cents


@router.get("/cars/{car_id}/comparison")
def get_comparison(car_id: int, session: CurrentSession, db: Db) -> ComparisonResponse:
    """The saved estimates of a bought car next to its costs so far, and its sale once sold."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    if not has_results(car):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} has no costs or results, because it was not bought.",
        )
    actual = results_of_cars(db, [car], dates.today())[car.id]
    estimates, expected = saved_estimates(estimate_of(db, car))
    result = comparison.compare(actual, car.sale_price_cents, estimates, expected)
    return ComparisonResponse.model_validate(result, from_attributes=True)


@router.get("/comparison/repairs")
def get_repairs(session: CurrentSession, db: Db) -> RepairsResponse:
    """How far off the repair estimates were on average, over the sold cars."""
    rows = db.execute(
        select(Car, BidEstimate.repairs_cents)
        .join(BidEstimate, BidEstimate.car_id == Car.id)
        .where(Car.owned_by(session.user_id), Car.stage == Stage.SOLD)
    ).all()
    actual = results_of_cars(db, [car for car, _ in rows], dates.today())
    figure = comparison.repairs_figure(
        (repairs, actual[car.id].cost_by_group[CostGroup.REPAIRS]) for car, repairs in rows
    )
    return RepairsResponse.model_validate(figure, from_attributes=True)
