"""The different cars bought or sold in the last 12 months. The rules are in "Dealer count" in
docs/domain.md. Only what is recorded: no limit and no verdict, the screen decides what to show.

Pure math on plain values, so it never touches the database.
"""

import datetime as dt
from collections.abc import Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Record:
    """A car as recorded. Its dates are only the ones that stand: a purchase date while it is
    bought or later, and a sale date while it is sold."""

    id: int
    name: str
    vin: str | None
    purchase_date: dt.date | None
    sale_date: dt.date | None


@dataclass(frozen=True)
class CountedRecord:
    record: Record
    purchase_in_period: bool
    sale_in_period: bool

    @property
    def latest_date(self) -> dt.date:
        """The latest of its dates in the period."""
        dates = [
            day
            for day, counts in (
                (self.record.purchase_date, self.purchase_in_period),
                (self.record.sale_date, self.sale_in_period),
            )
            if counts and day is not None
        ]
        return max(dates)


@dataclass(frozen=True)
class CountedCar:
    """One different car, with each of its records that has a date in the period."""

    vin: str | None
    # The latest date first.
    records: list[CountedRecord]


@dataclass(frozen=True)
class Count:
    today: dt.date
    first_day: dt.date
    # The latest date first.
    cars: list[CountedCar]


def first_day(today: dt.date) -> dt.date:
    """The same day a year ago, or February 28 from February 29. Both it and today count."""
    try:
        return today.replace(year=today.year - 1)
    except ValueError:
        return today.replace(year=today.year - 1, day=28)


def count(records: Iterable[Record], today: dt.date) -> Count:
    """The different cars bought or sold from first_day(today) to today, both included."""
    start = first_day(today)

    def in_period(day: dt.date | None) -> bool:
        return day is not None and start <= day <= today

    # Told apart by VIN. A record without one is its own car.
    groups: dict[str | int, list[CountedRecord]] = {}
    vins: dict[str | int, str | None] = {}
    for record in records:
        counted = CountedRecord(
            record, in_period(record.purchase_date), in_period(record.sale_date)
        )
        if not (counted.purchase_in_period or counted.sale_in_period):
            continue
        key = record.vin if record.vin is not None else record.id
        groups.setdefault(key, []).append(counted)
        vins[key] = record.vin

    def latest_first(counted: CountedRecord) -> tuple[dt.date, int]:
        return counted.latest_date, counted.record.id

    cars = [
        CountedCar(vins[key], sorted(group, key=latest_first, reverse=True))
        for key, group in groups.items()
    ]
    cars.sort(key=lambda car: latest_first(car.records[0]), reverse=True)
    return Count(today=today, first_day=start, cars=cars)
