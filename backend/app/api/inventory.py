"""The cars with what each has cost, what it should earn and what it waits for, for the Cars list.
The rules are in "The list of cars" in docs/domain.md.

Nothing is calculated here. Each figure comes from the function that the page with that figure uses.
"""

import datetime as dt
from collections.abc import Iterable
from enum import StrEnum
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import bids, comparison
from app.alerts import Alert, snoozed_until
from app.api.alerts import Found, find_alerts, snoozes_of
from app.api.bids import EstimatesBody, calculation
from app.api.cars import Db, list_cars
from app.api.comparison import saved_estimates
from app.api.fields import WithoutInput
from app.api.security import CurrentSession
from app.cars import WORKING_STAGES
from app.models import AlertKind, BidEstimate, Car, Stage, StoredFile, TitleType
from app.results import CarResults, profit, results_of_cars

router = APIRouter(route_class=WithoutInput)


class ProfitKind(StrEnum):
    # Sold, as in the results.
    REALIZED = "realized"
    # Listed: the asking price - the total cost so far, as in GET /cars/{id}/sale-at.
    AT_ASKING = "at_asking"
    # Not sold, from the saved estimates and the cost so far, as in GET /cars/{id}/comparison.
    EXPECTED = "expected"
    # In bidding, from the saved estimates, as in GET /cars/{id}/bid-estimates/at.
    AT_MAX_BID = "at_max_bid"


class InventoryAlert(BaseModel):
    """An alert as GET /alerts gives it. About a loan, it is the same for each car on that loan."""

    kind: AlertKind
    date: dt.date | None
    # For loan_overdue and loan_due this is for the whole loan, not the car's share of it.
    amount_cents: int | None


class InventoryCar(BaseModel):
    """What the list shows of a car, named as in GET /cars, and its figures."""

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

    # Both as in the results. Empty for a car in bidding or lost, because it was not bought.
    total_cost_cents: int | None
    days_held: int | None
    # Below 0 is a loss. Both empty when there is no such figure.
    profit_cents: int | None
    profit_kind: ProfitKind | None
    # The most urgent alert about the car that is not snoozed.
    alert: InventoryAlert | None
    # Its first photo, for GET /files/{id}/small.
    photo_id: int | None


def profit_of(
    car: Car, figures: CarResults | None, estimate: BidEstimate | None
) -> tuple[int, ProfitKind] | None:
    """The one profit figure of the car and what it is. Only saved estimates count."""
    if car.stage == Stage.BIDDING and estimate is not None and car.max_bid_cents is not None:
        estimates = calculation(EstimatesBody.model_validate(estimate))
        if estimates is not None:
            return bids.at_bid(estimates, car.max_bid_cents).profit_cents, ProfitKind.AT_MAX_BID
    if figures is None:
        return None
    if figures.profit_cents is not None:
        return figures.profit_cents, ProfitKind.REALIZED
    if car.stage == Stage.LISTED and car.asking_price_cents is not None:
        return profit(car.asking_price_cents, figures.total_cost_cents), ProfitKind.AT_ASKING
    compared = comparison.compare(figures, car.sale_price_cents, *saved_estimates(estimate))
    if compared.expected_profit_cents is None:
        return None
    return compared.expected_profit_cents, ProfitKind.EXPECTED


def first_alerts(found: Found, snoozed: Iterable[Alert]) -> dict[int, Alert]:
    """The most urgent alert about each car that is not snoozed, by car id.

    An alert about only a loan is about each unsold car with a share in it, paid off or not.
    """
    left_out = set(snoozed)
    first: dict[int, Alert] = {}
    for alert in found.alerts:
        if alert in left_out:
            continue
        about: list[int] = []
        if alert.car_id is not None:
            about = [alert.car_id]
        elif alert.loan_id is not None:
            on_loan = {share.car_id for share in found.loans[alert.loan_id].shares}
            about = [
                car.id
                for car in found.cars.values()
                if car.id in on_loan and car.stage in WORKING_STAGES
            ]
        for car_id in about:
            # They are in the order of urgency, so the first one stays.
            first.setdefault(car_id, alert)
    return first


def estimates_of_cars(db: Session, car_ids: list[int]) -> dict[int, BidEstimate]:
    rows = db.scalars(select(BidEstimate).where(BidEstimate.car_id.in_(car_ids)))
    return {row.car_id: row for row in rows}


def first_photos(db: Session, car_ids: list[int], user_id: int) -> dict[int, int]:
    """The id of each car's oldest photo, by car id. The files of its expenses never count."""
    rows = db.execute(
        select(StoredFile.car_id, func.min(StoredFile.id))
        .where(StoredFile.owned_by(user_id), StoredFile.car_id.in_(car_ids))
        .group_by(StoredFile.car_id)
    )
    return {car_id: file_id for car_id, file_id in rows}


@router.get("/inventory")
def list_inventory(
    session: CurrentSession,
    db: Db,
    stage: Annotated[list[Stage] | None, Query()] = None,
    q: str = "",
) -> list[InventoryCar]:
    """The cars of GET /cars, with the same filters and order, and the figures of each.

    The same queries however many cars there are. They run one after another, and not at one moment:
    a change saved in between can be in one figure and not yet in another, as on Home. The next
    request has it everywhere.
    """
    cars = {
        car.id: car for car in db.scalars(select(Car).where(Car.owned_by(session.user_id))).all()
    }
    ids = list(cars)
    found = find_alerts(db, session.user_id)
    snoozed = snoozed_until(found.alerts, snoozes_of(db, session.user_id), found.today)
    alerts = first_alerts(found, snoozed)
    figures = results_of_cars(db, cars.values(), found.today)
    estimates = estimates_of_cars(db, ids)
    photos = first_photos(db, ids, session.user_id)

    answer = []
    # Last, so that a car deleted meanwhile is left out with its figures.
    for listed in list_cars(session, db, stage, q):
        car = cars.get(listed.id)
        # Added meanwhile, so it has no figures yet.
        if car is None:
            continue
        # Moved meanwhile. The database already filtered by the new stage, but the car and its
        # figures are still those of the stage before, which was not asked for.
        if stage and listed.stage not in stage:
            continue
        result = figures.get(car.id)
        earned = profit_of(car, result, estimates.get(car.id))
        alert = alerts.get(car.id)
        answer.append(
            InventoryCar(
                **listed.model_dump(),
                total_cost_cents=None if result is None else result.total_cost_cents,
                days_held=None if result is None else result.days_held,
                profit_cents=None if earned is None else earned[0],
                profit_kind=None if earned is None else earned[1],
                alert=None
                if alert is None
                else InventoryAlert(
                    kind=alert.kind, date=alert.date, amount_cents=alert.amount_cents
                ),
                photo_id=photos.get(car.id),
            )
        )
    return answer
