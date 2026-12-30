"""Money is integer cents. See "Money and dates" in docs/domain.md."""

import math
from collections.abc import Sequence
from decimal import Decimal
from fractions import Fraction

# Exact amounts of cents, such as interest before it is rounded. Never float.
type Exact = int | Fraction | Decimal


def _exact(value: Exact) -> Fraction:
    if isinstance(value, float):
        raise TypeError("use int, Fraction or Decimal for money, never float")
    return Fraction(value)


def round_cents(amount: Exact) -> int:
    """Round to whole cents, half up. Negative amounts round like positive ones: -2.5 becomes -3.

    Only round when an amount is stored or shown, never in between.
    """
    value = _exact(amount)
    rounded = math.floor(abs(value) + Fraction(1, 2))
    return rounded if value >= 0 else -rounded


def split_cents(total: int, weights: Sequence[Exact]) -> list[int]:
    """Split whole cents in proportion to the weights. The parts always add up to the total.

    Each part gets its share rounded down, and the cents left over go one each to the parts with
    the largest remainders. On a tie the earlier part gets the cent.
    """
    if not isinstance(total, int):
        raise TypeError("the total must be whole cents")
    exact_weights = [_exact(weight) for weight in weights]
    if any(weight < 0 for weight in exact_weights):
        raise ValueError("weights must not be negative")
    weight_sum = sum(exact_weights)
    if weight_sum == 0:
        raise ValueError("at least one weight must be above zero")

    shares = [abs(total) * weight / weight_sum for weight in exact_weights]
    parts = [math.floor(share) for share in shares]
    leftover = abs(total) - sum(parts)
    by_remainder = sorted(range(len(parts)), key=lambda i: (parts[i] - shares[i], i))
    for i in by_remainder[:leftover]:
        parts[i] += 1
    return parts if total >= 0 else [-part for part in parts]
