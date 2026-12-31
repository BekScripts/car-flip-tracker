"""What needs attention: which alerts there are, in which order, and which are snoozed. The rules
are in "Alerts" in docs/domain.md.

Facts only, never a verdict. The days below are reminders of the app, not rules of the state.

Pure rules on plain values, so it never touches the database. Every figure is given: it comes from
app/loans.py, app/comparison.py, app/paperwork.py and app/backup_status.py.
"""

import datetime as dt
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass

from app.cars import WORKING_STAGES
from app.comparison import GroupComparison
from app.loans import Due
from app.models import Stage
from app.models.alerts import AlertKind

AUCTION_SOON_DAYS = 1
PICKUP_DAYS = 3
LOAN_DUE_DAYS = 7
BACKUP_AGE = dt.timedelta(hours=48)
TITLE_DAYS = 30
LISTED_DAYS = 45

ORDER = {kind: number for number, kind in enumerate(AlertKind)}


@dataclass(frozen=True)
class CarFacts:
    id: int
    stage: str
    auction_date: dt.date | None
    pickup_deadline: dt.date | None
    purchase_date: dt.date | None
    listed_date: dt.date | None
    sale_date: dt.date | None
    # "Title received" is missing on its paperwork.
    title_missing: bool
    # The repairs next to their saved estimate. Empty without saved estimates.
    repairs: GroupComparison | None


@dataclass(frozen=True)
class LoanFacts:
    id: int
    overdue_cents: int
    next_due: Due | None
    # What is still owed on each share that is not paid off, by car id.
    owed_cents: Mapping[int, int]


@dataclass(frozen=True)
class Alert:
    kind: AlertKind
    # A snooze belongs to this date.
    date: dt.date | None = None
    # Overdue, due, still owed, or over the estimate.
    amount_cents: int | None = None
    car_id: int | None = None
    loan_id: int | None = None


@dataclass(frozen=True)
class Snooze:
    kind: str
    car_id: int | None
    loan_id: int | None
    # The alert's date when it was snoozed.
    date: dt.date | None
    until: dt.date


def car_alerts(car: CarFacts, today: dt.date) -> Iterator[Alert]:
    """The alerts about a car alone. A date that is not filled in gives none."""
    if car.stage == Stage.BIDDING and car.auction_date is not None:
        if car.auction_date < today:
            yield Alert(AlertKind.AUCTION_PASSED, car.auction_date, car_id=car.id)
        elif (car.auction_date - today).days <= AUCTION_SOON_DAYS:
            yield Alert(AlertKind.AUCTION_SOON, car.auction_date, car_id=car.id)
    if (
        car.stage == Stage.BOUGHT
        and car.pickup_deadline is not None
        and (car.pickup_deadline - today).days <= PICKUP_DAYS
    ):
        yield Alert(AlertKind.PICKUP, car.pickup_deadline, car_id=car.id)
    if (
        car.stage in WORKING_STAGES
        and car.title_missing
        and car.purchase_date is not None
        and (today - car.purchase_date).days >= TITLE_DAYS
    ):
        yield Alert(AlertKind.TITLE, car.purchase_date, car_id=car.id)
    # An estimate of 0 does not count, because it is also what an untouched field holds.
    if (
        car.stage in WORKING_STAGES
        and car.repairs is not None
        and car.repairs.estimate_cents
        and car.repairs.over
    ):
        yield Alert(
            AlertKind.REPAIRS_OVER, amount_cents=car.repairs.difference_cents, car_id=car.id
        )
    if (
        car.stage == Stage.LISTED
        and car.listed_date is not None
        and (today - car.listed_date).days > LISTED_DAYS
    ):
        yield Alert(AlertKind.LISTED_LONG, car.listed_date, car_id=car.id)


def loan_alerts(loan: LoanFacts, cars: Mapping[int, CarFacts], today: dt.date) -> Iterator[Alert]:
    due = loan.next_due
    if loan.overdue_cents > 0:
        yield Alert(AlertKind.LOAN_OVERDUE, amount_cents=loan.overdue_cents, loan_id=loan.id)
    elif due is not None and 0 <= (due.date - today).days <= LOAN_DUE_DAYS:
        yield Alert(AlertKind.LOAN_DUE, due.date, due.amount_cents, loan_id=loan.id)
    for car_id, cents in loan.owed_cents.items():
        car = cars[car_id]
        if car.stage == Stage.SOLD:
            yield Alert(AlertKind.SOLD_LOAN_OPEN, car.sale_date, cents, car.id, loan.id)


def backup_alerts(last_backup_at: dt.datetime | None, now: dt.datetime) -> Iterator[Alert]:
    """The backup scripts write a UTC time. One without a time zone is not theirs, so it counts as
    never, like a file that cannot be read."""
    if last_backup_at is None or last_backup_at.tzinfo is None or now - last_backup_at > BACKUP_AGE:
        yield Alert(AlertKind.BACKUP)


def current_alerts(
    cars: Iterable[CarFacts],
    loans: Iterable[LoanFacts],
    last_backup_at: dt.datetime | None,
    now: dt.datetime,
    today: dt.date,
) -> list[Alert]:
    """Every alert there is now, snoozed or not: by kind, then the earliest date, then the id."""
    by_id = {car.id: car for car in cars}
    found = [alert for car in by_id.values() for alert in car_alerts(car, today)]
    found.extend(alert for loan in loans for alert in loan_alerts(loan, by_id, today))
    found.extend(backup_alerts(last_backup_at, now))
    return sorted(
        found,
        key=lambda alert: (
            ORDER[alert.kind],
            alert.date or dt.date.min,
            alert.car_id or 0,
            alert.loan_id or 0,
        ),
    )


def find(
    alerts: Iterable[Alert], kind: AlertKind, car_id: int | None, loan_id: int | None
) -> Alert | None:
    """There is at most one alert of a kind about the same car and loan."""
    wanted = (kind, car_id, loan_id)
    return next((a for a in alerts if (a.kind, a.car_id, a.loan_id) == wanted), None)


def snoozed_until(
    alerts: Iterable[Alert], snoozes: Iterable[Snooze], today: dt.date
) -> dict[Alert, dt.date]:
    """The day each snoozed alert comes back. It is back on that day, and at once when its date is
    not the one it was snoozed with."""
    saved = {
        (snooze.kind, snooze.car_id, snooze.loan_id, snooze.date): snooze.until
        for snooze in snoozes
        if today < snooze.until
    }
    return {
        alert: saved[key]
        for alert in alerts
        if (key := (alert.kind, alert.car_id, alert.loan_id, alert.date)) in saved
    }
