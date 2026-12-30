"""Overhead: add, edit, delete, change a repeating amount from a date, and the totals of a year.
The rules are in "Overhead" in docs/domain.md, and the dates and amounts in app/overhead.py."""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app import dates, overhead
from app.api.cars import refuse
from app.api.fields import Cents, OptionalText
from app.api.ownership import get_owned_or_404
from app.api.security import CurrentSession
from app.db import get_db
from app.models import Overhead, OverheadAmountChange, OverheadCategory, Repeat

router = APIRouter(prefix="/overhead")

Db = Annotated[Session, Depends(get_db)]

# A date typed with a two-digit year, such as 0026, is refused, as for loans.
EARLIEST_DATE = dt.date(2000, 1, 1)
TOO_EARLY = f"Must be in {EARLIEST_DATE.year} or later"


class AmountChangeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    starts_on: dt.date
    amount_cents: Cents

    @field_validator("starts_on")
    @classmethod
    def not_too_early(cls, value: dt.date) -> dt.date:
        if value < EARLIEST_DATE:
            raise ValueError(TOO_EARLY)
        return value


class OverheadCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Today when left out. For a repeating cost, the first date it is paid on.
    date: dt.date | None = None
    category: OverheadCategory
    description: OptionalText = None
    vendor: OptionalText = None
    # For a repeating cost, the first amount.
    amount_cents: Cents
    repeat: Repeat | None = None
    # The last day it can repeat on.
    end_date: dt.date | None = None
    # Later amounts of a repeating cost, such as when adding a deleted one back.
    amount_changes: list[AmountChangeBody] = []

    @field_validator("amount_changes")
    @classmethod
    def one_change_a_day(cls, value: list[AmountChangeBody]) -> list[AmountChangeBody]:
        days = [change.starts_on for change in value]
        if len(days) != len(set(days)):
            raise ValueError("Only one amount change for each date")
        return value


class OverheadUpdate(BaseModel):
    """Only the fields sent are changed. To change a repeating amount from a date on, use
    POST /overhead/{id}/amounts instead: amount_cents here changes every payment."""

    model_config = ConfigDict(extra="forbid")

    date: dt.date | None = None
    category: OverheadCategory | None = None
    description: OptionalText = None
    vendor: OptionalText = None
    amount_cents: Cents | None = None
    repeat: Repeat | None = None
    end_date: dt.date | None = None

    @field_validator("date", "category", "amount_cents", mode="before")
    @classmethod
    def not_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("Required")
        return value


class AmountChangeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    starts_on: dt.date
    amount_cents: int


class OverheadResponse(BaseModel):
    id: int
    date: dt.date
    category: OverheadCategory
    description: str | None
    vendor: str | None
    amount_cents: int
    repeat: Repeat | None
    end_date: dt.date | None
    # Oldest first.
    amount_changes: list[AmountChangeResponse]
    # The amount paid on the last date up to today, or the first amount before that.
    amount_now_cents: int
    # After today. Empty once it has ended, and for a cost paid once on or before today.
    next_date: dt.date | None
    # What is paid on the next date, after any amount change before it.
    next_amount_cents: int | None
    created_at: dt.datetime
    updated_at: dt.datetime


class PaymentResponse(BaseModel):
    """One date an overhead cost was paid on. A repeating cost has one for each date."""

    overhead_id: int
    date: dt.date
    category: OverheadCategory
    description: str | None
    vendor: str | None
    amount_cents: int
    repeat: Repeat | None


class MonthTotal(BaseModel):
    month: int
    total_cents: int


class CategoryTotal(BaseModel):
    category: OverheadCategory
    total_cents: int


class YearResponse(BaseModel):
    year: int
    total_cents: int
    # January to December, all twelve.
    months: list[MonthTotal]
    # Only the categories paid in this year, in the order of docs/domain.md.
    categories: list[CategoryTotal]
    # Paid in this year up to today, the latest first. Repeating dates after today are left out.
    payments: list[PaymentResponse]


def schedule_of(row: Overhead) -> overhead.Schedule:
    return overhead.Schedule(
        date=row.date,
        amount_cents=row.amount_cents,
        repeat=None if row.repeat is None else Repeat(row.repeat),
        end_date=row.end_date,
        amount_changes=[(change.starts_on, change.amount_cents) for change in row.amount_changes],
    )


def response(row: Overhead) -> OverheadResponse:
    today = dates.today()
    schedule = schedule_of(row)
    paid = overhead.paid_dates(schedule, today)
    coming = overhead.next_date(schedule, today)
    return OverheadResponse(
        id=row.id,
        date=row.date,
        category=OverheadCategory(row.category),
        description=row.description,
        vendor=row.vendor,
        amount_cents=row.amount_cents,
        repeat=schedule.repeat,
        end_date=row.end_date,
        amount_changes=[AmountChangeResponse.model_validate(c) for c in row.amount_changes],
        amount_now_cents=overhead.amount_on(schedule, paid[-1] if paid else row.date),
        next_date=coming,
        next_amount_cents=None if coming is None else overhead.amount_on(schedule, coming),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def check_schedule(row: Overhead) -> None:
    """The dates are not too early. The end date belongs to a repeating cost, and comes on or
    after its first date."""
    problems = {}
    if row.date < EARLIEST_DATE:
        problems["date"] = TOO_EARLY
    if row.end_date is not None and row.end_date < EARLIEST_DATE:
        problems["end_date"] = TOO_EARLY
    elif row.end_date is not None and row.repeat is None:
        problems["end_date"] = "Only a repeating cost has an end date"
    elif row.end_date is not None and row.end_date < row.date:
        problems["end_date"] = "Must be on or after the first date"
    refuse(problems)


def users_overhead(db: Session, user_id: int) -> list[Overhead]:
    return list(
        db.scalars(
            select(Overhead)
            .where(Overhead.owned_by(user_id))
            .options(selectinload(Overhead.amount_changes))
            .order_by(Overhead.date.desc(), Overhead.id.desc())
        )
    )


def year_payments(db: Session, user_id: int, year: int) -> list[tuple[Overhead, overhead.Payment]]:
    """What was paid in a year, up to today in APP_TIMEZONE, the oldest first."""
    until = min(dates.today(), dt.date(year, 12, 31))
    found = []
    for row in users_overhead(db, user_id):
        for payment in overhead.payments(
            row.id, OverheadCategory(row.category), schedule_of(row), until
        ):
            if payment.date.year == year:
                found.append((row, payment))
    found.sort(key=lambda item: (item[1].date, item[0].id))
    return found


@router.get("")
def list_overhead(session: CurrentSession, db: Db) -> list[OverheadResponse]:
    """Every overhead cost, the latest first date first, with what repeats next."""
    return [response(row) for row in users_overhead(db, session.user_id)]


@router.get("/year")
def get_year(
    session: CurrentSession, db: Db, year: Annotated[int | None, Query(ge=1900, le=9999)] = None
) -> YearResponse:
    """What was paid in a year, up to today in APP_TIMEZONE, with totals by month and category.

    This year when left out.
    """
    year = year or dates.today().year
    found = year_payments(db, session.user_id, year)
    totals = overhead.year_totals((payment for _, payment in found), year)
    found.reverse()
    return YearResponse(
        year=year,
        total_cents=totals.total_cents,
        months=[
            MonthTotal(month=month, total_cents=cents)
            for month, cents in enumerate(totals.by_month, start=1)
        ],
        categories=[
            CategoryTotal(category=category, total_cents=cents)
            for category, cents in totals.by_category.items()
        ],
        payments=[
            PaymentResponse(
                overhead_id=row.id,
                date=payment.date,
                category=payment.category,
                description=row.description,
                vendor=row.vendor,
                amount_cents=payment.amount_cents,
                repeat=None if row.repeat is None else Repeat(row.repeat),
            )
            for row, payment in found
        ],
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_overhead(body: OverheadCreate, session: CurrentSession, db: Db) -> OverheadResponse:
    if body.amount_changes and body.repeat is None:
        refuse({"amount_changes": "Only a repeating cost has amount changes"})
    row = Overhead(
        user_id=session.user_id,
        **body.model_dump(exclude={"amount_changes"}) | {"date": body.date or dates.today()},
    )
    row.amount_changes = [
        OverheadAmountChange(**change.model_dump()) for change in body.amount_changes
    ]
    check_schedule(row)
    db.add(row)
    db.commit()
    return response(row)


@router.get("/{overhead_id}")
def get_overhead(overhead_id: int, session: CurrentSession, db: Db) -> OverheadResponse:
    return response(get_owned_or_404(db, Overhead, overhead_id, session.user_id))


@router.patch("/{overhead_id}")
def update_overhead(
    overhead_id: int, body: OverheadUpdate, session: CurrentSession, db: Db
) -> OverheadResponse:
    row = get_owned_or_404(db, Overhead, overhead_id, session.user_id)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(row, field, value)
    if row.repeat is None and row.amount_changes:
        refuse({"repeat": "Delete the amount changes first, or keep it repeating"})
    check_schedule(row)
    db.commit()
    return response(row)


@router.delete("/{overhead_id}")
def delete_overhead(overhead_id: int, session: CurrentSession, db: Db) -> OverheadResponse:
    """Deletes every payment of a repeating cost, past ones too. To stop one, set its end date.

    Answers with what was deleted, as it was at that moment, so Undo can add exactly that back.
    """
    row = get_owned_or_404(db, Overhead, overhead_id, session.user_id)
    deleted = response(row)
    db.delete(row)
    db.commit()
    return deleted


@router.post("/{overhead_id}/amounts")
def change_amount(
    overhead_id: int, body: AmountChangeBody, session: CurrentSession, db: Db
) -> OverheadResponse:
    """A new amount from a date on. The payments before it keep their amount. A change on a date
    that already has one replaces it."""
    row = get_owned_or_404(db, Overhead, overhead_id, session.user_id)
    if row.repeat is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A cost paid once has one amount. Edit it instead."
        )
    same_day = next((c for c in row.amount_changes if c.starts_on == body.starts_on), None)
    if same_day is None:
        row.amount_changes.append(OverheadAmountChange(**body.model_dump()))
    else:
        same_day.amount_cents = body.amount_cents
    db.commit()
    db.refresh(row, ["amount_changes"])
    return response(row)


@router.delete("/{overhead_id}/amounts/{change_id}")
def delete_amount_change(
    overhead_id: int, change_id: int, session: CurrentSession, db: Db
) -> OverheadResponse:
    """The amount before the change applies again from its date on."""
    row = get_owned_or_404(db, Overhead, overhead_id, session.user_id)
    change = next((c for c in row.amount_changes if c.id == change_id), None)
    if change is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    row.amount_changes.remove(change)
    db.commit()
    return response(row)
