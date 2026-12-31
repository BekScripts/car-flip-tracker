"""What needs attention, and putting an alert off until a date. The rules are in "Alerts" in
docs/domain.md, and the pure ones in app/alerts.py.

Data only: the words are for the screen.
"""

import datetime as dt
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, HTTPException, status
from pydantic import AfterValidator, BaseModel, ConfigDict
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app import alerts, comparison, dates, paperwork
from app.alerts import Alert, CarFacts, LoanFacts, Snooze
from app.api.cars import Db
from app.api.comparison import saved_estimates
from app.api.export import car_name
from app.api.fields import RecordDate
from app.api.loans import figures_of, load_loans
from app.api.ownership import lock_owned
from app.api.security import CurrentSession
from app.backup_status import read_backup_status
from app.cars import WORKING_STAGES
from app.comparison import GroupComparison
from app.models import (
    AlertKind,
    AlertSnooze,
    BidEstimate,
    Car,
    ChecklistItem,
    Loan,
    PaperworkItem,
    Stage,
)
from app.models.alerts import SNOOZABLE_KINDS
from app.results import CostGroup, results_of_cars

router = APIRouter(prefix="/alerts")


def snoozable(value: AlertKind) -> AlertKind:
    if value not in SNOOZABLE_KINDS:
        raise ValueError("An overdue loan cannot be snoozed")
    return value


def after_today(value: dt.date) -> dt.date:
    if value <= dates.today():
        raise ValueError("Must be after today")
    return value


class SnoozeBody(BaseModel):
    """The alert as GET /alerts gives it, and the day it comes back."""

    model_config = ConfigDict(extra="forbid")

    kind: Annotated[AlertKind, AfterValidator(snoozable)]
    # The car and the loan it is about. Left out when it is about none.
    car_id: int | None = None
    loan_id: int | None = None
    # From tomorrow to a year from today.
    until: Annotated[RecordDate, AfterValidator(after_today)]


class AlertCar(BaseModel):
    id: int
    name: str


class AlertLoan(BaseModel):
    id: int
    lender: str


class AlertResponse(BaseModel):
    kind: AlertKind
    # The auction, the pickup deadline, the due date, the sale, the purchase or the listed date.
    # Empty for an overdue loan, the backup and the repairs.
    date: dt.date | None
    # What is overdue, due or still owed, or how far the repairs are over their estimate. Empty
    # for the other kinds.
    amount_cents: int | None
    # What it is about. The backup is about neither, and an open loan of a sold car about both.
    car: AlertCar | None
    loan: AlertLoan | None


class SnoozedAlertResponse(AlertResponse):
    # The day it comes back.
    until: dt.date


class AlertsResponse(BaseModel):
    # Both by kind, then the earliest date, then the id.
    alerts: list[AlertResponse]
    snoozed: list[SnoozedAlertResponse]


@dataclass(frozen=True)
class Found:
    """Every alert there is now, snoozed or not, with the cars and loans they are about."""

    alerts: list[Alert]
    cars: dict[int, Car]
    loans: dict[int, Loan]
    today: dt.date

    def response(self, alert: Alert) -> AlertResponse:
        car = None if alert.car_id is None else self.cars[alert.car_id]
        loan = None if alert.loan_id is None else self.loans[alert.loan_id]
        return AlertResponse(
            kind=alert.kind,
            date=alert.date,
            amount_cents=alert.amount_cents,
            car=None if car is None else AlertCar(id=car.id, name=car_name(car)),
            loan=None if loan is None else AlertLoan(id=loan.id, lender=loan.lender),
        )


def repairs_of(db: Session, cars: list[Car], today: dt.date) -> dict[int, GroupComparison]:
    """The repairs next to their estimate, by car id, for the cars with saved estimates."""
    rows = {
        row.car_id: row
        for row in db.scalars(
            select(BidEstimate).where(BidEstimate.car_id.in_([car.id for car in cars]))
        )
    }
    estimated = [car for car in cars if car.id in rows]
    actual = results_of_cars(db, estimated, today)
    repairs = {}
    for car in estimated:
        compared = comparison.compare(
            actual[car.id], car.sale_price_cents, *saved_estimates(rows[car.id])
        )
        repairs[car.id] = next(g for g in compared.groups if g.group == CostGroup.REPAIRS)
    return repairs


def cars_without_title(db: Session, cars: list[Car], in_loan: set[int]) -> set[int]:
    """The ids of the cars whose paperwork is missing "Title received"."""
    rows = {
        row.car_id: row
        for row in db.scalars(
            select(PaperworkItem).where(
                PaperworkItem.car_id.in_([car.id for car in cars]),
                PaperworkItem.item == ChecklistItem.TITLE_RECEIVED,
            )
        )
    }
    return {
        car.id
        for car in cars
        for entry in paperwork.checklist(
            car.stage,
            car.title_type,
            car.id in in_loan,
            [rows[car.id]] if car.id in rows else [],
        )
        if entry.item == ChecklistItem.TITLE_RECEIVED and entry.missing
    }


def loan_facts(loan: Loan, today: dt.date) -> LoanFacts:
    """The figures of the loan as its page shows them."""
    figures = figures_of(loan, today)
    payoff = figures.status.payoff_by_car()
    return LoanFacts(
        id=loan.id,
        overdue_cents=figures.overdue_cents,
        next_due=figures.next_due,
        owed_cents={
            car_id: payoff[car_id]
            for car_id, share in figures.status.shares.items()
            if not share.paid_off
        },
    )


def find_alerts(db: Session, user_id: int) -> Found:
    """The same queries however many cars and loans there are."""
    today = dates.today()
    cars = list(db.scalars(select(Car).where(Car.owned_by(user_id), Car.stage != Stage.LOST)))
    loans = load_loans(db, user_id)
    unsold = [car for car in cars if car.stage in WORKING_STAGES]
    repairs = repairs_of(db, unsold, today)
    in_loan = {share.car_id for loan in loans for share in loan.shares}
    without_title = cars_without_title(db, unsold, in_loan)
    found = alerts.current_alerts(
        [
            CarFacts(
                id=car.id,
                stage=car.stage,
                auction_date=car.auction_date,
                pickup_deadline=car.pickup_deadline,
                purchase_date=car.purchase_date,
                listed_date=car.listed_date,
                sale_date=car.sale_date,
                title_missing=car.id in without_title,
                repairs=repairs.get(car.id),
            )
            for car in cars
        ],
        [loan_facts(loan, today) for loan in loans],
        read_backup_status().last_backup_at,
        dt.datetime.now(dt.UTC),
        today,
    )
    return Found(found, {car.id: car for car in cars}, {loan.id: loan for loan in loans}, today)


def snoozes_of(db: Session, user_id: int) -> Iterable[Snooze]:
    return [
        Snooze(row.kind, row.car_id, row.loan_id, row.date, row.until)
        for row in db.scalars(select(AlertSnooze).where(AlertSnooze.owned_by(user_id)))
    ]


def list_of(db: Session, user_id: int, found: Found) -> AlertsResponse:
    until = alerts.snoozed_until(found.alerts, snoozes_of(db, user_id), found.today)
    return AlertsResponse(
        alerts=[found.response(alert) for alert in found.alerts if alert not in until],
        snoozed=[
            SnoozedAlertResponse(**found.response(alert).model_dump(), until=until[alert])
            for alert in found.alerts
            if alert in until
        ],
    )


def alert_or_409(found: Found, kind: AlertKind, car_id: int | None, loan_id: int | None) -> Alert:
    """Another user's car or loan gives the same answer, so its existence is not given away."""
    alert = alerts.find(found.alerts, kind, car_id, loan_id)
    if alert is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This alert is not there now.")
    return alert


def lock_subject(db: Session, car_id: int | None, loan_id: int | None, user_id: int) -> None:
    """Hold what an alert is about, the car before the loan. One that is not there has no alert, so
    alert_or_409 answers."""
    if car_id is not None:
        lock_owned(db, Car, [car_id], user_id)
    if loan_id is not None:
        lock_owned(db, Loan, [loan_id], user_id)


def saved_list(db: Session, user_id: int, found: Found) -> AlertsResponse:
    """Save, with the list built before the commit lets the car and loan go, as in save_car()."""
    answer = list_of(db, user_id, found)
    db.commit()
    return answer


@router.get("")
def list_alerts(session: CurrentSession, db: Db) -> AlertsResponse:
    """What needs attention now, and what is snoozed with the day it comes back."""
    return list_of(db, session.user_id, find_alerts(db, session.user_id))


@router.put("/snooze")
def snooze(body: SnoozeBody, session: CurrentSession, db: Db) -> AlertsResponse:
    """Put an alert off until a day, or change that day. It is back on it, and at once when its
    date changes. Answers with the list after it."""
    lock_subject(db, body.car_id, body.loan_id, session.user_id)
    found = find_alerts(db, session.user_id)
    alert = alert_or_409(found, body.kind, body.car_id, body.loan_id)
    values = {"date": alert.date, "until": body.until}
    # In one statement, so that snoozing the same alert twice at the same moment works too.
    db.execute(
        insert(AlertSnooze)
        .values(
            user_id=session.user_id,
            kind=alert.kind,
            car_id=alert.car_id,
            loan_id=alert.loan_id,
            **values,
        )
        .on_conflict_do_update(
            index_elements=["user_id", "kind", "car_id", "loan_id"],
            set_=values | {"updated_at": func.now()},
        )
    )
    return saved_list(db, session.user_id, found)


@router.delete("/snooze")
def end_snooze(
    kind: AlertKind,
    session: CurrentSession,
    db: Db,
    car_id: int | None = None,
    loan_id: int | None = None,
) -> AlertsResponse:
    """Bring a snoozed alert back now. One that is not snoozed stays as it is. Answers with the
    list after it."""
    lock_subject(db, car_id, loan_id, session.user_id)
    found = find_alerts(db, session.user_id)
    alert = alert_or_409(found, kind, car_id, loan_id)
    db.execute(
        delete(AlertSnooze).where(
            AlertSnooze.owned_by(session.user_id),
            AlertSnooze.kind == alert.kind,
            AlertSnooze.car_id.is_not_distinct_from(alert.car_id),
            AlertSnooze.loan_id.is_not_distinct_from(alert.loan_id),
        )
    )
    return saved_list(db, session.user_id, found)
