"""Bid estimates of a car, the maximum bid, and each user's defaults. The rules are in "Bids" in
docs/domain.md, and the math is in app/bids.py."""

from typing import Annotated, Self

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import bids
from app.api.cars import Db
from app.api.fields import MAX_INTEGER, Cents
from app.api.ownership import get_owned_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.models import BidDefaults, BidEstimate, Car

router = APIRouter()

BasisPoints = Annotated[int, Field(ge=0, le=MAX_INTEGER)]


class Target(BaseModel):
    """Exactly one of the two: an amount, or a percentage of the total cost."""

    target_profit_cents: Cents | None = None
    # Of the total cost: 2000 is 20%.
    target_profit_basis_points: BasisPoints | None = None

    @model_validator(mode="after")
    def one_target(self) -> Self:
        if (self.target_profit_cents is None) == (self.target_profit_basis_points is None):
            raise ValueError("Give the target profit as an amount or as a percentage, not both")
        return self


class Fees(Target):
    # 12.5% of the bid is 1250.
    auction_fee_basis_points: BasisPoints
    auction_fee_fixed_cents: Cents


class DefaultsBody(Fees):
    model_config = ConfigDict(extra="forbid", from_attributes=True)


class EstimatesBody(Fees):
    """Replaces all of a car's estimates."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    # Without it there is no maximum bid.
    expected_sale_price_cents: Cents | None
    repairs_cents: Cents = 0
    shipping_cents: Cents = 0
    selling_costs_cents: Cents = 0
    other_costs_cents: Cents = 0


class AtBidResponse(BaseModel):
    """What a bid would lead to, if the estimates hold."""

    bid_cents: int
    auction_fees_cents: int
    total_cost_cents: int
    # Below 0 is a loss.
    profit_cents: int
    # 1250 is 12.5%. Empty when the total cost is 0.
    return_basis_points: int | None
    meets_target: bool


class MaxBidResponse(BaseModel):
    # Whole dollars, as cents. Empty when there is no room for profit.
    max_bid_cents: int | None
    room_for_profit: bool
    # What that bid would lead to. Empty when there is no room for profit.
    at_max_bid: AtBidResponse | None


class CalculationBody(EstimatesBody):
    # The bid going on right now, to see what it would lead to.
    bid_cents: Cents | None = None


class CalculationResponse(BaseModel):
    # Empty until the expected sale price is known.
    max_bid: MaxBidResponse | None
    # Empty without a bid, or until the expected sale price is known.
    at_bid: AtBidResponse | None


class EstimatesResponse(EstimatesBody):
    # False while the estimates are only the user's defaults, not saved for this car yet.
    saved: bool
    # Empty until the expected sale price is known.
    max_bid: MaxBidResponse | None


NO_DEFAULTS = DefaultsBody(
    auction_fee_basis_points=0, auction_fee_fixed_cents=0, target_profit_cents=0
)


def defaults_of(db: Session, user_id: int) -> DefaultsBody:
    row = db.get(BidDefaults, user_id)
    return NO_DEFAULTS if row is None else DefaultsBody.model_validate(row)


def estimate_of(db: Session, car: Car) -> BidEstimate | None:
    return db.scalar(select(BidEstimate).where(BidEstimate.car_id == car.id))


def calculation(body: EstimatesBody) -> bids.Estimates | None:
    if body.expected_sale_price_cents is None:
        return None
    return bids.Estimates(**body.model_dump(include=set(EstimatesBody.model_fields)))


def at_bid_response(estimates: bids.Estimates, bid_cents: int) -> AtBidResponse:
    return AtBidResponse.model_validate(bids.at_bid(estimates, bid_cents), from_attributes=True)


def max_bid_response(estimates: bids.Estimates | None) -> MaxBidResponse | None:
    if estimates is None:
        return None
    cents = bids.max_bid(estimates)
    return MaxBidResponse(
        max_bid_cents=cents,
        room_for_profit=cents is not None,
        at_max_bid=None if cents is None else at_bid_response(estimates, cents),
    )


def response(body: EstimatesBody, saved: bool) -> EstimatesResponse:
    fields = body.model_dump(include=set(EstimatesBody.model_fields))
    return EstimatesResponse(**fields, saved=saved, max_bid=max_bid_response(calculation(body)))


def estimates_of(db: Session, car: Car) -> tuple[EstimatesBody, bool]:
    """The car's estimates, or the user's defaults while it has none."""
    row = estimate_of(db, car)
    if row is not None:
        return EstimatesBody.model_validate(row), True
    defaults = defaults_of(db, car.user_id)
    return EstimatesBody(**defaults.model_dump(), expected_sale_price_cents=None), False


@router.get("/bid-defaults")
def get_defaults(session: CurrentSession, db: Db) -> DefaultsBody:
    """The auction fees and target profit that new estimates start from."""
    return defaults_of(db, session.user_id)


@router.put("/bid-defaults")
def set_defaults(body: DefaultsBody, session: CurrentSession, db: Db) -> DefaultsBody:
    """Only estimates made after this start from the new defaults. Saved ones keep theirs."""
    row = db.get(BidDefaults, session.user_id) or BidDefaults(user_id=session.user_id)
    for field, value in body.model_dump().items():
        setattr(row, field, value)
    db.add(row)
    db.commit()
    return DefaultsBody.model_validate(row)


@router.post("/bid-calculation")
def calculate(body: CalculationBody) -> CalculationResponse:
    """The maximum bid, and the figures at a bid, from estimates that are not saved anywhere.

    For bidding on a car before it is added, and for showing changes before they are saved. Only
    for logged-in users, like every route that is not public.
    """
    estimates = calculation(body)
    return CalculationResponse(
        max_bid=max_bid_response(estimates),
        at_bid=None
        if estimates is None or body.bid_cents is None
        else at_bid_response(estimates, body.bid_cents),
    )


@router.get("/cars/{car_id}/bid-estimates")
def get_estimates(car_id: int, session: CurrentSession, db: Db) -> EstimatesResponse:
    """The estimates with the maximum bid. In any stage, so they can be compared after buying."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    return response(*estimates_of(db, car))


@router.put("/cars/{car_id}/bid-estimates")
def set_estimates(
    car_id: int, body: EstimatesBody, session: CurrentSession, db: Db
) -> EstimatesResponse:
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    row = estimate_of(db, car) or BidEstimate(car_id=car.id)
    for field, value in body.model_dump().items():
        setattr(row, field, value)
    db.add(row)
    db.commit()
    return response(body, saved=True)


@router.get("/cars/{car_id}/bid-estimates/at")
def get_at_bid(
    car_id: int,
    session: CurrentSession,
    db: Db,
    bid_cents: Annotated[int, Query(ge=0, le=MAX_INTEGER)],
) -> AtBidResponse:
    """The expected fees, total cost and profit at any bid."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    estimates = calculation(estimates_of(db, car)[0])
    if estimates is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Add the expected sale price first, to know the profit."
        )
    return at_bid_response(estimates, bid_cents)
