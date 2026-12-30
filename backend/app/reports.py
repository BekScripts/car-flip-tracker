"""The figures of the business reports, for a year or all time. The rules are in "Reports" in
docs/domain.md.

Plain functions without database access. The figures of each car come from results_of_cars in
app/results.py, and the overhead payments from app/overhead.py, so nothing is calculated a second
way. Only the end figures are rounded, half up, as app/money.py does.
"""

import datetime as dt
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from fractions import Fraction

from app import overhead
from app.models import PURCHASED_STAGES, Car, Stage
from app.money import round_cents
from app.results import CarResults, CostGroup


@dataclass(frozen=True)
class SoldCar:
    id: int
    name: str
    make: str
    auction_source: str | None
    sale_date: dt.date
    sale_price_cents: int
    results: CarResults


@dataclass(frozen=True)
class BidResult:
    """A bid that was won or lost, on the date it was decided."""

    date: dt.date
    won: bool
    # Only for a lost bid with both known: what the car went for minus our maximum bid.
    above_max_bid_cents: int | None = None


@dataclass(frozen=True)
class Totals:
    revenue_cents: int
    total_cost_cents: int
    profit_cents: int
    overhead_cents: int
    business_profit_cents: int
    cars_sold: int
    # Empty without cars.
    average_profit_cents: int | None
    # Empty when the total cost is 0.
    return_basis_points: int | None
    average_days_held: int | None


@dataclass(frozen=True)
class Period:
    """A month of a year, or a whole year when the month is empty."""

    year: int
    month: int | None
    cars_sold: int
    profit_cents: int
    overhead_cents: int
    business_profit_cents: int


@dataclass(frozen=True)
class CarLine:
    id: int
    name: str
    sale_date: dt.date
    total_cost_cents: int
    profit_cents: int
    return_basis_points: int | None


@dataclass(frozen=True)
class Group:
    """The cars sold of one make or one auction source."""

    name: str
    cars_sold: int
    profit_cents: int
    average_profit_cents: int | None
    return_basis_points: int | None
    average_days_held: int | None


@dataclass(frozen=True)
class Bids:
    won: int
    lost: int
    # Won / (won + lost). Empty without any.
    win_rate_basis_points: int | None
    # Over the lost bids with a final price and a maximum bid, how many of them there are.
    average_above_max_bid_cents: int | None
    above_max_bid_cars: int


@dataclass(frozen=True)
class Report:
    # Empty for all time.
    year: int | None
    totals: Totals
    # The 12 months of the year, or each year of all time, oldest first.
    periods: list[Period]
    # The best profit first, and on a tie the later sale.
    cars: list[CarLine]
    # Most cars first, then by name.
    makes: list[Group]
    auction_sources: list[Group]
    # Every group, in order. They add up to the total cost.
    cost_groups: dict[CostGroup, int]
    bids: Bids
    # The years that can be chosen, oldest first.
    years: list[int]


def average(total: int, count: int) -> int | None:
    """Rounded half up. Empty without anything to average."""
    return round_cents(Fraction(total, count)) if count else None


def basis_points(part: int, whole: int) -> int | None:
    """Part / whole in basis points, 1250 for 12.5%, rounded half up. Empty when the whole is 0."""
    return round_cents(Fraction(part, whole) * 10_000) if whole else None


def bid_result(car: Car) -> BidResult | None:
    """A won bid is a car that was in bidding and is now bought or later, dated its purchase date.
    A lost bid is a car in lost, dated when it moved there. Any other car is neither: still in
    bidding, or added as already bought."""
    if car.stage == Stage.LOST:
        above = None
        if car.lost_sold_for_cents is not None and car.max_bid_cents is not None:
            above = car.lost_sold_for_cents - car.max_bid_cents
        return BidResult(date=car.stage_date, won=False, above_max_bid_cents=above)
    if car.stage in PURCHASED_STAGES and any(c.stage == Stage.BIDDING for c in car.stage_changes):
        # The database makes sure a bought car has its purchase date.
        assert car.purchase_date is not None
        return BidResult(date=car.purchase_date, won=True)
    return None


def group_key(name: str | None) -> str:
    """Names that differ only in capitals or spaces around them are one group."""
    return (name or "").strip().casefold()


def totals(cars: Sequence[SoldCar], overhead_cents: int) -> Totals:
    profit = sum(car.results.profit_cents or 0 for car in cars)
    cost = sum(car.results.total_cost_cents for car in cars)
    days = sum(car.results.days_held for car in cars)
    return Totals(
        revenue_cents=sum(car.sale_price_cents for car in cars),
        total_cost_cents=cost,
        profit_cents=profit,
        overhead_cents=overhead_cents,
        business_profit_cents=profit - overhead_cents,
        cars_sold=len(cars),
        average_profit_cents=average(profit, len(cars)),
        return_basis_points=basis_points(profit, cost),
        average_days_held=average(days, len(cars)),
    )


def period(year: int, month: int | None, cars: Sequence[SoldCar], overhead_cents: int) -> Period:
    profit = sum(car.results.profit_cents or 0 for car in cars)
    return Period(
        year=year,
        month=month,
        cars_sold=len(cars),
        profit_cents=profit,
        overhead_cents=overhead_cents,
        business_profit_cents=profit - overhead_cents,
    )


def car_line(car: SoldCar) -> CarLine:
    # A sold car always has a profit.
    assert car.results.profit_cents is not None
    return CarLine(
        id=car.id,
        name=car.name,
        sale_date=car.sale_date,
        total_cost_cents=car.results.total_cost_cents,
        profit_cents=car.results.profit_cents,
        return_basis_points=basis_points(car.results.profit_cents, car.results.total_cost_cents),
    )


def grouped(cars: Sequence[SoldCar], name_of: Callable[[SoldCar], str | None]) -> list[Group]:
    """Cars sold by make or auction source, written as on the car sold last. A car without a
    name is in a group of its own with an empty name. Most cars first, then by name."""
    members: dict[str, list[SoldCar]] = {}
    last_sold: dict[str, SoldCar] = {}
    for car in cars:
        key = group_key(name_of(car))
        members.setdefault(key, []).append(car)
        last = last_sold.get(key)
        if last is None or (car.sale_date, car.id) > (last.sale_date, last.id):
            last_sold[key] = car
    found = []
    for key, group in members.items():
        figures = totals(group, 0)
        found.append(
            Group(
                name=(name_of(last_sold[key]) or "").strip(),
                cars_sold=figures.cars_sold,
                profit_cents=figures.profit_cents,
                average_profit_cents=figures.average_profit_cents,
                return_basis_points=figures.return_basis_points,
                average_days_held=figures.average_days_held,
            )
        )
    found.sort(key=lambda group: (-group.cars_sold, group_key(group.name)))
    return found


def bids(results: Sequence[BidResult]) -> Bids:
    won = sum(1 for result in results if result.won)
    lost = len(results) - won
    above = [
        result.above_max_bid_cents
        for result in results
        if not result.won and result.above_max_bid_cents is not None
    ]
    return Bids(
        won=won,
        lost=lost,
        win_rate_basis_points=basis_points(won, won + lost),
        average_above_max_bid_cents=average(sum(above), len(above)),
        above_max_bid_cars=len(above),
    )


def years(
    cars: Iterable[SoldCar],
    payments: Iterable[overhead.Payment],
    bid_results: Iterable[BidResult],
    today: dt.date,
) -> list[int]:
    """From the first year with a sale, an overhead payment or a bid result to this year, or to a
    later year with a sale or bid result dated in it, so that all time adds up."""
    found = (
        {car.sale_date.year for car in cars}
        | {payment.date.year for payment in payments}
        | {result.date.year for result in bid_results}
    )
    return list(range(min(found, default=today.year), max(found | {today.year}) + 1))


def report(
    cars: Sequence[SoldCar],
    payments: Sequence[overhead.Payment],
    bid_results: Sequence[BidResult],
    year: int | None,
    today: dt.date,
) -> Report:
    """The report of the cars sold in a year, or of all time when the year is empty.

    Takes every sold car, every overhead payment up to today and every bid result of the user, and
    picks those dated in the year.
    """

    def wanted(day: dt.date) -> bool:
        return year is None or day.year == year

    chosen = [car for car in cars if wanted(car.sale_date)]
    paid = [payment for payment in payments if wanted(payment.date)]
    choosable = years(cars, payments, bid_results, today)

    if year is None:
        periods = [
            period(
                each,
                None,
                [car for car in chosen if car.sale_date.year == each],
                overhead.year_totals(paid, each).total_cents,
            )
            for each in choosable
        ]
    else:
        by_month = overhead.year_totals(paid, year).by_month
        periods = [
            period(
                year,
                month,
                [car for car in chosen if car.sale_date.month == month],
                by_month[month - 1],
            )
            for month in range(1, 13)
        ]

    cost_groups = dict.fromkeys(CostGroup, 0)
    for car in chosen:
        for group, cents in car.results.cost_by_group.items():
            cost_groups[group] += cents

    lines = [car_line(car) for car in chosen]
    lines.sort(key=lambda line: (line.profit_cents, line.sale_date, line.id), reverse=True)

    return Report(
        year=year,
        totals=totals(chosen, sum(payment.amount_cents for payment in paid)),
        periods=periods,
        cars=lines,
        makes=grouped(chosen, lambda car: car.make),
        auction_sources=grouped(chosen, lambda car: car.auction_source),
        cost_groups=cost_groups,
        bids=bids([result for result in bid_results if wanted(result.date)]),
        years=choosable,
    )
