"""Where a car's estimates were off. The rules are at the end of "Bids" in docs/domain.md.

Plain functions without database access, like app/bids.py and app/results.py. The actual costs are
the cost groups of app/results.py, and the estimated auction fees come from app/bids.py.
"""

import dataclasses
from collections.abc import Iterable
from dataclasses import dataclass
from fractions import Fraction

from app import bids
from app.money import round_cents
from app.results import CarResults, CostGroup

# The groups that have an estimate, in the order of the cost groups.
ESTIMATED_GROUPS = (
    CostGroup.AUCTION_FEES,
    CostGroup.SHIPPING,
    CostGroup.REPAIRS,
    CostGroup.SELLING,
    CostGroup.OTHER,
)

# Below this many cars, the repairs figure says too little to show.
MIN_REPAIRS_CARS = 3


@dataclass(frozen=True)
class GroupComparison:
    group: CostGroup
    # The three below are empty without saved estimates.
    estimate_cents: int | None
    actual_cents: int
    # Actual - estimate.
    difference_cents: int | None
    # The actual cost is above the estimate.
    over: bool | None


@dataclass(frozen=True)
class Comparison:
    # False while the car has no saved estimates. Then there is nothing to compare with.
    saved_estimates: bool
    groups: list[GroupComparison]
    # Actual amounts only.
    purchase_price_cents: int
    loan_cost_cents: int
    # Empty without saved estimates, or until it is known.
    expected_sale_price_cents: int | None
    # Only once sold. The difference is sale price - expected sale price.
    sale_price_cents: int | None
    sale_price_difference_cents: int | None
    # The expected profit at the price paid, as at_bid gives it. Leaves out loan cost.
    planned_profit_cents: int | None
    # Only once sold. The difference is profit - planned profit.
    profit_cents: int | None
    profit_difference_cents: int | None
    # Only while unsold.
    expected_profit_cents: int | None


def estimated_groups(estimates: bids.Estimates, price_paid_cents: int) -> dict[CostGroup, int]:
    """The estimate of each group, with the auction fees at the price paid."""
    return {
        CostGroup.AUCTION_FEES: bids.auction_fees(estimates, price_paid_cents),
        CostGroup.SHIPPING: estimates.shipping_cents,
        CostGroup.REPAIRS: estimates.repairs_cents,
        CostGroup.SELLING: estimates.selling_costs_cents,
        CostGroup.OTHER: estimates.other_costs_cents,
    }


def expected_profit(
    expected_sale_price_cents: int,
    actual: dict[CostGroup, int],
    estimated: dict[CostGroup, int],
) -> int:
    """Expected sale price - purchase price - loan cost so far - for each group the larger of the
    estimate and the actual cost. Money spent over the plan lowers it, and money not spent yet
    still counts."""
    return (
        expected_sale_price_cents
        - actual[CostGroup.PURCHASE]
        - actual[CostGroup.LOAN]
        - sum(max(estimated[group], actual[group]) for group in ESTIMATED_GROUPS)
    )


def compare(
    actual: CarResults,
    sale_price_cents: int | None,
    estimates: bids.Estimates | None,
    expected_sale_price_cents: int | None,
) -> Comparison:
    """The saved estimates of a bought car next to what happened.

    Estimates are the saved ones, None without them. The expected sale price is given on its own,
    because it may not be known: the one in the estimates is not used.
    """
    groups = actual.cost_by_group
    price_paid = groups[CostGroup.PURCHASE]
    estimated = None if estimates is None else estimated_groups(estimates, price_paid)
    expected = None if estimates is None else expected_sale_price_cents
    planned = None
    if estimates is not None and expected is not None:
        known = dataclasses.replace(estimates, expected_sale_price_cents=expected)
        planned = bids.at_bid(known, price_paid).profit_cents
    sold = sale_price_cents is not None
    return Comparison(
        saved_estimates=estimated is not None,
        groups=[
            GroupComparison(
                group=group,
                estimate_cents=None if estimated is None else estimated[group],
                actual_cents=groups[group],
                difference_cents=None if estimated is None else groups[group] - estimated[group],
                over=None if estimated is None else groups[group] > estimated[group],
            )
            for group in ESTIMATED_GROUPS
        ],
        purchase_price_cents=price_paid,
        loan_cost_cents=groups[CostGroup.LOAN],
        expected_sale_price_cents=expected,
        sale_price_cents=sale_price_cents,
        sale_price_difference_cents=None
        if sale_price_cents is None or expected is None
        else sale_price_cents - expected,
        planned_profit_cents=planned,
        profit_cents=actual.profit_cents,
        profit_difference_cents=None
        if actual.profit_cents is None or planned is None
        else actual.profit_cents - planned,
        expected_profit_cents=None
        if sold or expected is None or estimated is None
        else expected_profit(expected, groups, estimated),
    )


@dataclass(frozen=True)
class RepairsFigure:
    # Both empty below MIN_REPAIRS_CARS. Actual - estimated repairs per car.
    average_difference_cents: int | None
    # The total difference / the total of the estimates: 1250 is 12.5%.
    share_basis_points: int | None
    # How many cars the figures are based on.
    cars: int


def repairs_figure(cars: Iterable[tuple[int, int]]) -> RepairsFigure:
    """From the repair estimate and the actual repairs of each sold car with saved estimates.

    A repair estimate of 0 does not count, because it is also what an untouched field holds.
    """
    counted = [(estimate, spent) for estimate, spent in cars if estimate > 0]
    if len(counted) < MIN_REPAIRS_CARS:
        return RepairsFigure(
            average_difference_cents=None, share_basis_points=None, cars=len(counted)
        )
    difference = sum(spent - estimate for estimate, spent in counted)
    estimates = sum(estimate for estimate, _ in counted)
    return RepairsFigure(
        average_difference_cents=round_cents(Fraction(difference, len(counted))),
        share_basis_points=round_cents(Fraction(difference * bids.WHOLE, estimates)),
        cars=len(counted),
    )
