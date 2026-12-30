"""When overhead is paid and how much, and its totals. The rules are in "Overhead" in
docs/domain.md.

Plain functions without database access. Repeating costs are not stored payment by payment:
their payments are worked out from the first date, the repeat, the end date and the amount changes,
so changing the amount from a date on never changes the payments before it.
"""

import datetime as dt
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass

from app.loans import add_months
from app.models import OverheadCategory, Repeat

MONTHS_BETWEEN = {Repeat.MONTHLY: 1, Repeat.YEARLY: 12}


@dataclass(frozen=True)
class Schedule:
    date: dt.date
    amount_cents: int
    repeat: Repeat | None = None
    end_date: dt.date | None = None
    # (starts_on, amount_cents): the amount from that date on.
    amount_changes: Sequence[tuple[dt.date, int]] = ()


@dataclass(frozen=True)
class Payment:
    overhead_id: int
    date: dt.date
    category: OverheadCategory
    amount_cents: int


def dates(schedule: Schedule) -> Iterator[dt.date]:
    """Every date it is paid on, in order, and without end for a repeating cost that has none.

    Each date is counted from the first one, so a cost on the 31st is paid on the last day of a
    shorter month and on the 31st again after it.
    """
    if schedule.repeat is None:
        yield schedule.date
        return
    step = MONTHS_BETWEEN[schedule.repeat]
    n = 0
    while True:
        day = add_months(schedule.date, n * step)
        if schedule.end_date is not None and day > schedule.end_date:
            return
        yield day
        n += 1


def paid_dates(schedule: Schedule, until: dt.date) -> list[dt.date]:
    """The dates paid on up to and including the given date, such as today."""
    found = []
    for day in dates(schedule):
        if day > until:
            break
        found.append(day)
    return found


def next_date(schedule: Schedule, today: dt.date) -> dt.date | None:
    """The first date after today it will be paid on. None once it has ended or was paid once."""
    return next((day for day in dates(schedule) if day > today), None)


def amount_on(schedule: Schedule, day: dt.date) -> int:
    """The amount of the change in effect on that day, or the first amount before any."""
    amount = schedule.amount_cents
    for starts_on, cents in sorted(schedule.amount_changes):
        if starts_on <= day:
            amount = cents
    return amount


def payments(
    overhead_id: int, category: OverheadCategory, schedule: Schedule, until: dt.date
) -> list[Payment]:
    """What was paid up to and including the given date. Later dates are not spent yet."""
    return [
        Payment(overhead_id, day, category, amount_on(schedule, day))
        for day in paid_dates(schedule, until)
    ]


@dataclass(frozen=True)
class YearTotals:
    total_cents: int
    # January first, all twelve.
    by_month: list[int]
    # Only the categories with payments, in the order of docs/domain.md.
    by_category: dict[OverheadCategory, int]


def year_totals(year_payments: Iterable[Payment], year: int) -> YearTotals:
    """Overhead belongs to its own date, so a payment counts in the year and month it is dated."""
    by_month = [0] * 12
    by_category = dict.fromkeys(OverheadCategory, 0)
    used = set()
    for payment in year_payments:
        if payment.date.year != year:
            continue
        by_month[payment.date.month - 1] += payment.amount_cents
        by_category[payment.category] += payment.amount_cents
        used.add(payment.category)
    return YearTotals(
        total_cents=sum(by_month),
        by_month=by_month,
        by_category={
            category: cents for category, cents in by_category.items() if category in used
        },
    )
