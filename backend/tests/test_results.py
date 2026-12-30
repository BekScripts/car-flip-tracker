import datetime as dt
from collections.abc import Iterator
from fractions import Fraction

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import ExpenseCategory, Stage
from app.results import (
    GROUP_OF_CATEGORY,
    CarCosts,
    CarResults,
    CostGroup,
    break_even,
    cost_by_group,
    days_held,
    money_tied_up,
    profit,
    results,
    results_of_cars,
    return_on_cost,
    total_cost,
)
from tests.factories import make_car, make_expense, make_user

TODAY = dt.date(2026, 6, 1)


def groups(**cents: int) -> dict[CostGroup, int]:
    """Every group, 0 unless given."""
    return dict.fromkeys(CostGroup, 0) | {CostGroup(group): value for group, value in cents.items()}


# Worked examples, figured out by hand.


def test_a_profit() -> None:
    # Bought for $8,500.00 on March 3 and sold for $12,500.00 on May 15.
    # Expenses: auction fees $650.00, shipping $400.00, parts $234.50, labor $300.00, and a $50.00
    # refund for parts.
    #   Net expenses: 650.00 + 400.00 + 234.50 + 300.00 - 50.00 = $1,534.50
    #   Total cost:   8,500.00 + 1,534.50 = $10,034.50
    #   Repairs:      234.50 + 300.00 - 50.00 = $484.50
    #   Profit:       12,500.00 - 10,034.50 = $2,465.50
    #   Return:       2,465.50 / 10,034.50 = 24.570...%
    #   Days held:    28 left in March + 30 in April + 15 in May = 73
    costs = CarCosts(
        purchase_price_cents=850_000,
        purchase_date=dt.date(2026, 3, 3),
        expenses_cents={
            "auction_fees": 65_000,
            "shipping": 40_000,
            "parts": 23_450 - 5_000,
            "labor": 30_000,
        },
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=1_250_000,
        sale_date=dt.date(2026, 5, 15),
    )

    assert results(costs, TODAY) == CarResults(
        total_cost_cents=1_003_450,
        cost_by_group=groups(
            purchase=850_000, auction_fees=65_000, shipping=40_000, repairs=48_450
        ),
        break_even_cents=1_003_450,
        days_held=73,
        profit_cents=246_550,
        return_on_cost=Fraction(246_550, 1_003_450),
        money_tied_up_cents=None,
        # No loan to pay off.
        cash_left_cents=1_250_000,
    )


def test_a_loss() -> None:
    # Bought for $5,000.00 on January 10 and sold for $6,000.00 on February 9.
    # Expenses: parts $1,200.00 and selling fees $150.00.
    #   Total cost: 5,000.00 + 1,200.00 + 150.00 = $6,350.00
    #   Profit:     6,000.00 - 6,350.00 = -$350.00, a loss
    #   Return:     -350.00 / 6,350.00 = -5.51...%
    #   Days held:  21 left in January + 9 in February = 30
    costs = CarCosts(
        purchase_price_cents=500_000,
        purchase_date=dt.date(2026, 1, 10),
        expenses_cents={"parts": 120_000, "selling_fees": 15_000},
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=600_000,
        sale_date=dt.date(2026, 2, 9),
    )

    result = results(costs, TODAY)

    assert result.total_cost_cents == 635_000
    assert result.cost_by_group == groups(purchase=500_000, repairs=120_000, selling=15_000)
    assert result.profit_cents == -35_000
    assert result.return_on_cost == Fraction(-35_000, 635_000)
    assert result.days_held == 30


def test_refunds_larger_than_the_expenses_of_a_group() -> None:
    # Bought for $2,000.00. Parts for $300.00, then the old engine sold off for $450.00.
    #   Repairs:    300.00 - 450.00 = -$150.00
    #   Total cost: 2,000.00 - 150.00 = $1,850.00
    costs = CarCosts(
        purchase_price_cents=200_000,
        purchase_date=dt.date(2026, 5, 1),
        expenses_cents={"parts": 30_000 - 45_000},
        loan_cost_cents=0,
        loan_cash_cents=0,
    )

    result = results(costs, TODAY)

    assert result.total_cost_cents == 185_000
    assert result.cost_by_group == groups(purchase=200_000, repairs=-15_000)
    assert result.break_even_cents == 185_000


def test_a_same_day_sale() -> None:
    # Bought for $3,000.00 and sold for $3,600.00 on April 10, without expenses.
    #   Profit:    3,600.00 - 3,000.00 = $600.00
    #   Return:    600.00 / 3,000.00 = 20%
    #   Days held: 0
    costs = CarCosts(
        purchase_price_cents=300_000,
        purchase_date=dt.date(2026, 4, 10),
        expenses_cents={},
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=360_000,
        sale_date=dt.date(2026, 4, 10),
    )

    result = results(costs, TODAY)

    assert (result.profit_cents, result.return_on_cost, result.days_held) == (
        60_000,
        Fraction(1, 5),
        0,
    )


def test_zero_cost() -> None:
    # Given away for $0.00 without expenses, and sold for $500.00.
    #   Total cost: $0.00
    #   Profit:     $500.00
    #   Return:     empty, because it cannot be divided by 0
    costs = CarCosts(
        purchase_price_cents=0,
        purchase_date=dt.date(2026, 4, 1),
        expenses_cents={},
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=50_000,
        sale_date=dt.date(2026, 4, 20),
    )

    result = results(costs, TODAY)

    assert (result.total_cost_cents, result.profit_cents, result.return_on_cost) == (
        0,
        50_000,
        None,
    )


def test_an_unsold_car() -> None:
    # Bought for $8,500.00 on May 1, with $1,000.00 of expenses, and still in repair on June 1.
    # A loan gave $7,000.00 of principal, with $150.00 of lender fees. $850.00 was paid back, and
    # interest so far is $123.45.
    #   Loan cost:     123.45 interest + 150.00 fees = $273.45
    #   Total cost:    8,500.00 + 1,000.00 + 273.45 = $9,773.45, which is the break-even price
    #   Loan cash:     150.00 fees - 7,000.00 principal + 850.00 paid = -$6,000.00
    #   Money tied up: 8,500.00 + 1,000.00 - 6,000.00 = $3,500.00
    #   Days held:     30 left in May + 1 in June = 31
    #   Profit and return: empty until it sells
    costs = CarCosts(
        purchase_price_cents=850_000,
        purchase_date=dt.date(2026, 5, 1),
        expenses_cents={"parts": 100_000},
        loan_cost_cents=27_345,
        loan_cash_cents=15_000 - 700_000 + 85_000,
    )

    assert results(costs, TODAY) == CarResults(
        total_cost_cents=977_345,
        cost_by_group=groups(purchase=850_000, repairs=100_000, loan=27_345),
        break_even_cents=977_345,
        days_held=31,
        profit_cents=None,
        return_on_cost=None,
        money_tied_up_cents=350_000,
        cash_left_cents=None,
    )


# The single figures


def test_every_category_has_a_group() -> None:
    assert set(GROUP_OF_CATEGORY) == set(ExpenseCategory)


def test_the_groups_add_up_to_the_total_cost() -> None:
    expenses = {category: 1_001 * (i + 1) for i, category in enumerate(ExpenseCategory)}
    expenses[ExpenseCategory.TIRES] = -7_777

    by_group = cost_by_group(850_000, expenses, 12_345)

    assert list(by_group) == list(CostGroup)
    assert sum(by_group.values()) == total_cost(850_000, sum(expenses.values()), 12_345)


def test_single_figures() -> None:
    assert total_cost(100, 20, 3) == 123
    assert profit(100, 123) == -23
    assert return_on_cost(1, 3) == Fraction(1, 3)
    assert return_on_cost(5, 0) is None
    assert days_held(dt.date(2026, 12, 31), dt.date(2027, 1, 1)) == 1
    assert break_even(123) == 123
    assert money_tied_up(100, 20, -50) == 70


# Many cars at once


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def test_results_of_many_cars_take_two_queries(db: Session, queries: list[str]) -> None:
    owner = make_user(db)
    sold = make_car(db, owner, Stage.SOLD)
    make_expense(db, sold, category="parts", amount_cents=30_000)
    make_expense(db, sold, category="parts", amount_cents=5_000, is_refund=True)
    make_expense(db, sold, category="shipping", amount_cents=40_000)
    repair = make_car(db, owner, Stage.REPAIR)
    make_expense(db, repair, category="labor", amount_cents=20_000)
    listed = make_car(db, owner, Stage.LISTED)
    bidding = make_car(db, owner, Stage.BIDDING)
    lost = make_car(db, owner, Stage.LOST)
    queries.clear()

    by_car = results_of_cars(db, [sold, repair, listed, bidding, lost], TODAY)

    # The expenses, and the loans, of which there are none.
    assert len(queries) == 2
    # Bidding and lost cars never count.
    assert list(by_car) == [sold.id, repair.id, listed.id]
    # The factory buys every car for $8,500.00 on March 3, and sells it for $12,500.00 on May 15.
    assert by_car[sold.id].cost_by_group == groups(
        purchase=850_000, repairs=25_000, shipping=40_000
    )
    assert by_car[sold.id].profit_cents == 1_250_000 - 915_000
    assert by_car[repair.id].total_cost_cents == 870_000
    assert by_car[repair.id].money_tied_up_cents == 870_000
    assert by_car[listed.id].total_cost_cents == 850_000


def test_results_of_no_bought_cars_take_no_query(db: Session, queries: list[str]) -> None:
    bidding = make_car(db, make_user(db), Stage.BIDDING)
    queries.clear()

    assert results_of_cars(db, [bidding], TODAY) == {}
    assert queries == []
