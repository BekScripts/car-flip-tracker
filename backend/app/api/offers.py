"""Offers buyers made for a car, and what a sale at any price would bring. The rules are in
"Offers" in docs/domain.md, and the figures come from app/results.py, as on the car page.

An offer is only a note: it never counts in a figure, and accepting one is recording the sale.
"""

import datetime as dt
from collections.abc import Callable, Coroutine
from fractions import Fraction
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import AfterValidator, BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import cars, dates
from app.api.cars import Db
from app.api.fields import MAX_INTEGER, Cents, OptionalText, RecordDate
from app.api.ownership import get_owned_or_404, lock_child_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.models import PURCHASED_STAGES, Car, Offer, Stage
from app.models.offers import MAX_BUYER_NAME_LENGTH, MAX_NOTE_LENGTH, MAX_PHONE_LENGTH
from app.money import round_cents
from app.results import SaleFigures, SaleOn, sale_on


class WithoutInput(APIRoute):
    """Validation errors without the values sent, so that a buyer's name or phone number is never
    repeated in an error message."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def without_input(request: Request) -> Response:
            try:
                return await handler(request)
            except RequestValidationError as exc:
                raise RequestValidationError(
                    [{k: v for k, v in error.items() if k != "input"} for error in exc.errors()]
                ) from None

        return without_input


router = APIRouter(route_class=WithoutInput)


def at_most(length: int) -> Callable[[str | None], str | None]:
    def check(value: str | None) -> str | None:
        if value is not None and len(value) > length:
            raise ValueError(f"At most {length} characters")
        return value

    return check


def not_after_today(value: dt.date) -> dt.date:
    if value > dates.today():
        raise ValueError("Must not be after today")
    return value


Amount = Annotated[int, Field(ge=1, le=MAX_INTEGER)]
OfferDate = Annotated[RecordDate, AfterValidator(not_after_today)]
BuyerName = Annotated[OptionalText, AfterValidator(at_most(MAX_BUYER_NAME_LENGTH))]
Phone = Annotated[OptionalText, AfterValidator(at_most(MAX_PHONE_LENGTH))]
Note = Annotated[OptionalText, AfterValidator(at_most(MAX_NOTE_LENGTH))]


class OfferBody(BaseModel):
    """Replaces every field. Blank text means none."""

    model_config = ConfigDict(extra="forbid")

    amount_cents: Amount
    # Today when left out.
    date: OfferDate | None = None
    buyer_name: BuyerName = None
    # As typed, without spaces around it.
    phone: Phone = None
    note: Note = None


class SaleFiguresResponse(BaseModel):
    # Below 0 is a loss.
    profit_cents: int
    # Profit / total cost in basis points: 1250 is 12.5%. Empty when the total cost is 0.
    return_basis_points: int | None
    cash_left_cents: int


class SaleAtResponse(SaleFiguresResponse):
    """What the results would say right after recording a sale at the price, on the date and with
    the selling fees. The main figures leave the loans as they are, so what is still owed comes off
    the cash left."""

    price_cents: int
    break_even_cents: int
    # What pays off the car's share of its loans on the date, as GET /cars/{id}/payoffs says.
    loan_payoff_cents: int
    # The same figures when the sale also pays off the loans. Empty when nothing is owed, and
    # when the sale cannot pay them off then: after today, or before one of those loans started.
    # On a loan shared by several cars it can be a cent apart for each such loan, because the
    # results round what the cars owe together and a payoff rounds the car's own share.
    with_payoff: SaleFiguresResponse | None


class OfferResponse(BaseModel):
    id: int
    amount_cents: int
    date: dt.date
    buyer_name: str | None
    phone: str | None
    note: str | None
    # A sale at the amount today, as in GET /cars/{id}/sale-at. All empty once the car is sold.
    profit_cents: int | None
    return_basis_points: int | None
    cash_left_cents: int | None
    with_payoff: SaleFiguresResponse | None


class OffersResponse(BaseModel):
    # Empty once the car is sold.
    break_even_cents: int | None
    # The highest first, then the latest date, then the one added last.
    offers: list[OfferResponse]


def basis_points(value: Fraction | None) -> int | None:
    # Rounded half up, like money, as in the results.
    return None if value is None else round_cents(value * 10_000)


def shown(figures: SaleFigures) -> SaleFiguresResponse:
    return SaleFiguresResponse(
        profit_cents=figures.profit_cents,
        return_basis_points=basis_points(figures.return_on_cost),
        cash_left_cents=figures.cash_left_cents,
    )


def check_bought(car: Car) -> None:
    """Undoing a win keeps the offers out of sight, and they are back once it is bought again."""
    if car.stage not in PURCHASED_STAGES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} has no offers or results, because it was not bought.",
        )


def check_unsold(car: Car) -> None:
    if car.stage == Stage.SOLD:
        raise HTTPException(status.HTTP_409_CONFLICT, "The car is already sold.")


def bought_car(db: Session, car_id: int, user_id: int) -> Car:
    car = get_owned_or_404(db, Car, car_id, user_id)
    check_bought(car)
    return car


def owned_offer(db: Session, offer_id: int, user_id: int) -> Offer:
    """An offer to change or delete, with its car locked."""
    offer = lock_child_or_404(db, Offer, offer_id, Car, Offer.car_id, user_id)
    check_bought(offer.car)
    return offer


def check_sale_date(car: Car, price_cents: int, on: dt.date) -> None:
    """Refuse a date that recording the sale refuses, by the same rule and in the same words."""
    # Never added to the session, so nothing of it is saved.
    sold = Car(
        stage=Stage.SOLD,
        purchase_price_cents=car.purchase_price_cents,
        purchase_date=car.purchase_date,
        sale_price_cents=price_cents,
        sale_date=on,
    )
    message = cars.field_problems(sold).get("sale_date")
    if message is not None:
        raise RequestValidationError(
            [{"type": "value_error", "loc": ("query", "date"), "msg": message}]
        )


def sale_of(db: Session, car: Car) -> SaleOn | None:
    """What a sale today without selling fees would bring. Empty once sold."""
    today = dates.today()
    return None if car.stage == Stage.SOLD else sale_on(db, car, today, today)


def response(offer: Offer, sale: SaleOn | None) -> OfferResponse:
    figures = None if sale is None else sale.at(offer.amount_cents)
    with_payoff = None if sale is None else sale.at_with_payoff(offer.amount_cents)
    return OfferResponse(
        id=offer.id,
        amount_cents=offer.amount_cents,
        date=offer.date,
        buyer_name=offer.buyer_name,
        phone=offer.phone,
        note=offer.note,
        profit_cents=None if figures is None else figures.profit_cents,
        return_basis_points=None if figures is None else basis_points(figures.return_on_cost),
        cash_left_cents=None if figures is None else figures.cash_left_cents,
        with_payoff=None if with_payoff is None else shown(with_payoff),
    )


def save(db: Session, offer: Offer, car: Car, body: OfferBody) -> OfferResponse:
    """The answer is built before the commit lets the car go, as in save_car()."""
    offer.amount_cents = body.amount_cents
    offer.date = body.date or dates.today()
    offer.buyer_name = body.buyer_name
    offer.phone = body.phone
    offer.note = body.note
    db.flush()
    answer = response(offer, sale_of(db, car))
    db.commit()
    return answer


@router.get("/cars/{car_id}/sale-at")
def get_sale_at(
    car_id: int,
    price_cents: Annotated[int, Query(ge=0, le=MAX_INTEGER)],
    session: CurrentSession,
    db: Db,
    date: RecordDate | None = None,
    selling_fees_cents: Annotated[Cents, Query()] = 0,
) -> SaleAtResponse:
    """What recording a sale at the price would make the results say, for a car from bought to
    listed. The date is today when left out. Nothing is saved."""
    car = bought_car(db, car_id, session.user_id)
    check_unsold(car)
    today = dates.today()
    if date is not None:
        check_sale_date(car, price_cents, date)
    sale = sale_on(db, car, date or today, today, selling_fees_cents)
    figures = shown(sale.at(price_cents))
    with_payoff = sale.at_with_payoff(price_cents)
    return SaleAtResponse(
        **figures.model_dump(),
        price_cents=price_cents,
        break_even_cents=sale.break_even_cents,
        loan_payoff_cents=sale.loan_payoff_cents,
        with_payoff=None if with_payoff is None else shown(with_payoff),
    )


@router.get("/cars/{car_id}/offers")
def list_offers(car_id: int, session: CurrentSession, db: Db) -> OffersResponse:
    """The car's offers, with what a sale at each would bring today while it is unsold. The same
    queries however many offers it has."""
    car = bought_car(db, car_id, session.user_id)
    sale = sale_of(db, car)
    offers = db.scalars(
        select(Offer)
        .where(Offer.car_id == car.id)
        .order_by(Offer.amount_cents.desc(), Offer.date.desc(), Offer.id.desc())
    )
    return OffersResponse(
        break_even_cents=None if sale is None else sale.break_even_cents,
        offers=[response(offer, sale) for offer in offers],
    )


@router.post("/cars/{car_id}/offers", status_code=status.HTTP_201_CREATED)
def add_offer(car_id: int, body: OfferBody, session: CurrentSession, db: Db) -> OfferResponse:
    """Add an offer for a car from bought to listed. It changes nothing else about the car."""
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    check_bought(car)
    check_unsold(car)
    offer = Offer(car_id=car.id)
    db.add(offer)
    return save(db, offer, car, body)


@router.put("/offers/{offer_id}")
def update_offer(offer_id: int, body: OfferBody, session: CurrentSession, db: Db) -> OfferResponse:
    """Replace an offer, also once the car is sold, such as to remove a phone number."""
    offer = owned_offer(db, offer_id, session.user_id)
    return save(db, offer, offer.car, body)


@router.delete("/offers/{offer_id}")
def delete_offer(offer_id: int, session: CurrentSession, db: Db) -> OfferResponse:
    """Answers with what was deleted, as it was at that moment, so Undo can add it back."""
    offer = owned_offer(db, offer_id, session.user_id)
    deleted = response(offer, sale_of(db, offer.car))
    db.delete(offer)
    db.commit()
    return deleted
