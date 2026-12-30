"""The highest safe bid for a car, and the expected profit at any bid. The rules are in "Bids" in
docs/domain.md.

Plain functions without database access, like app/results.py.
"""

from dataclasses import dataclass
from fractions import Fraction

from app.money import round_cents

# Basis points in a whole: 10000 is 100%.
WHOLE = 10_000


@dataclass(frozen=True)
class Estimates:
    expected_sale_price_cents: int
    repairs_cents: int
    shipping_cents: int
    selling_costs_cents: int
    other_costs_cents: int
    # Auction fees are this share of the bid, plus the fixed amount.
    auction_fee_basis_points: int
    auction_fee_fixed_cents: int
    # Exactly one is set: an amount, or a percentage of the total cost.
    target_profit_cents: int | None
    target_profit_basis_points: int | None


@dataclass(frozen=True)
class AtBid:
    """What a bid would lead to, if the estimates hold."""

    bid_cents: int
    auction_fees_cents: int
    total_cost_cents: int
    # Below 0 is a loss.
    profit_cents: int
    # Profit / total cost in basis points, rounded half up. Empty when the total cost is 0.
    return_basis_points: int | None
    meets_target: bool


def auction_fees(estimates: Estimates, bid_cents: int) -> int:
    """The percentage of the bid, rounded half up to the cent, plus the fixed amount."""
    share = Fraction(bid_cents * estimates.auction_fee_basis_points, WHOLE)
    return round_cents(share) + estimates.auction_fee_fixed_cents


def at_bid(estimates: Estimates, bid_cents: int) -> AtBid:
    if bid_cents < 0:
        raise ValueError("a bid cannot be below 0")
    fees = auction_fees(estimates, bid_cents)
    total = (
        bid_cents
        + fees
        + estimates.repairs_cents
        + estimates.shipping_cents
        + estimates.selling_costs_cents
        + estimates.other_costs_cents
    )
    profit = estimates.expected_sale_price_cents - total
    return AtBid(
        bid_cents=bid_cents,
        auction_fees_cents=fees,
        total_cost_cents=total,
        profit_cents=profit,
        return_basis_points=round_cents(Fraction(profit * WHOLE, total)) if total else None,
        meets_target=meets_target(estimates, profit, total),
    )


def meets_target(estimates: Estimates, profit_cents: int, total_cost_cents: int) -> bool:
    if estimates.target_profit_cents is not None:
        return profit_cents >= estimates.target_profit_cents
    assert estimates.target_profit_basis_points is not None
    # Profit / total cost >= target, without dividing, so a total cost of 0 needs no exception.
    return profit_cents * WHOLE >= total_cost_cents * estimates.target_profit_basis_points


def max_bid(estimates: Estimates) -> int | None:
    """The highest bid in whole dollars, as cents, that still meets the target profit.

    None when even a bid of 0 misses it: there is no room for profit.

    The fees grow with the bid, so the profit only goes down as the bid goes up. That makes it
    safe to search for the last whole dollar that meets the target, instead of guessing at the
    fees. Above the expected sale price, the profit is below 0 and below any target.
    """
    if not at_bid(estimates, 0).meets_target:
        return None
    # Dollars: low always meets the target, high never does.
    low, high = 0, estimates.expected_sale_price_cents // 100 + 1
    while high - low > 1:
        middle = (low + high) // 2
        if at_bid(estimates, middle * 100).meets_target:
            low = middle
        else:
            high = middle
    return low * 100
