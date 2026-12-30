import random
from decimal import Decimal
from fractions import Fraction

import pytest

from app.money import Exact, round_cents, split_cents


@pytest.mark.parametrize(
    ("amount", "expected"),
    [
        (7, 7),
        (Fraction(1, 2), 1),
        (Fraction(3, 2), 2),  # half up, not to the even neighbour
        (Fraction(5, 2), 3),
        (Decimal("2.4999"), 2),
        (Decimal("2.5"), 3),
        (Fraction(2, 3), 1),
        (Fraction(1, 3), 0),
        (Decimal("-2.5"), -3),
        (Decimal("-2.4"), -2),
        (0, 0),
    ],
)
def test_round_cents(amount: Exact, expected: int) -> None:
    assert round_cents(amount) == expected


def test_round_cents_refuses_float() -> None:
    with pytest.raises(TypeError):
        round_cents(2.5)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("total", "weights", "expected"),
    [
        (100, [1, 1, 1], [34, 33, 33]),
        (100, [1, 1, 1, 1, 1, 1], [17, 17, 17, 17, 16, 16]),
        (100, [1, 3], [25, 75]),
        # 7.14, 1.43, 1.43: the leftover cent goes to the largest remainder, then the earlier part.
        (10, [5, 1, 1], [7, 2, 1]),
        (10, [1, 1, 5], [2, 1, 7]),
        (1000, [Fraction(1, 3), Fraction(2, 3)], [333, 667]),
        (999, [Decimal("0.5"), Decimal("0.5")], [500, 499]),
        (100, [0, 1], [0, 100]),
        (0, [1, 2], [0, 0]),
        (-100, [1, 1, 1], [-34, -33, -33]),
    ],
)
def test_split_cents(total: int, weights: list[Exact], expected: list[int]) -> None:
    assert split_cents(total, weights) == expected


def test_split_cents_always_adds_up() -> None:
    rng = random.Random(6)
    for _ in range(1000):
        total = rng.randint(0, 10_000_000)
        weights = [rng.randint(0, 5_000_000) for _ in range(rng.randint(1, 8))]
        weights[0] += 1
        parts = split_cents(total, weights)

        assert sum(parts) == total
        for part, weight in zip(parts, weights, strict=True):
            assert abs(part - Fraction(total * weight, sum(weights))) < 1


@pytest.mark.parametrize("weights", [[], [0, 0], [1, -1]])
def test_split_cents_refuses_weights_that_cannot_split(weights: list[int]) -> None:
    with pytest.raises(ValueError):
        split_cents(100, weights)


def test_split_cents_refuses_float() -> None:
    with pytest.raises(TypeError):
        split_cents(100, [0.5, 0.5])  # type: ignore[list-item]
    with pytest.raises(TypeError):
        split_cents(100.0, [1, 1])  # type: ignore[arg-type]
