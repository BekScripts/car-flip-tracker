"""What a car cost and what it earned. The rules are in "Costs of a car" and "Results" in
docs/domain.md.

Every screen and report gets its figures from here. The calculations are plain functions without
database access. Only results_of_cars reads the database, once for any number of cars.
"""

import datetime as dt
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from fractions import Fraction

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models import PURCHASED_STAGES, Car, Expense, ExpenseCategory


class CostGroup(StrEnum):
    PURCHASE = "purchase"
    AUCTION_FEES = "auction_fees"
    SHIPPING = "shipping"
    REPAIRS = "repairs"
    SELLING = "selling"
    OTHER = "other"
    LOAN = "loan"


# The group of each expense category, as listed in docs/domain.md.
GROUP_OF_CATEGORY = {
    ExpenseCategory.AUCTION_FEES: CostGroup.AUCTION_FEES,
    ExpenseCategory.SHIPPING: CostGroup.SHIPPING,
    ExpenseCategory.PARTS: CostGroup.REPAIRS,
    ExpenseCategory.LABOR: CostGroup.REPAIRS,
    ExpenseCategory.BODY_PAINT: CostGroup.REPAIRS,
    ExpenseCategory.TIRES: CostGroup.REPAIRS,
    ExpenseCategory.DETAILING: CostGroup.REPAIRS,
    ExpenseCategory.ADVERTISING: CostGroup.SELLING,
    ExpenseCategory.SELLING_FEES: CostGroup.SELLING,
    ExpenseCategory.INSPECTION_TITLE: CostGroup.OTHER,
    ExpenseCategory.STORAGE: CostGroup.OTHER,
    ExpenseCategory.FUEL: CostGroup.OTHER,
    ExpenseCategory.INSURANCE: CostGroup.OTHER,
    ExpenseCategory.OTHER: CostGroup.OTHER,
}


def total_cost(purchase_price_cents: int, net_expenses_cents: int, loan_cost_cents: int) -> int:
    """Purchase price + expenses - refunds + loan cost. Net expenses are expenses - refunds."""
    return purchase_price_cents + net_expenses_cents + loan_cost_cents


def cost_by_group(
    purchase_price_cents: int, expenses_cents: Mapping[str, int], loan_cost_cents: int
) -> dict[CostGroup, int]:
    """The total cost split into groups, every group in order. They add up to the total cost.

    Expenses are expenses - refunds by category, so a group can be below 0 when more came back.
    """
    groups = dict.fromkeys(CostGroup, 0)
    groups[CostGroup.PURCHASE] = purchase_price_cents
    for category, cents in expenses_cents.items():
        groups[GROUP_OF_CATEGORY[ExpenseCategory(category)]] += cents
    groups[CostGroup.LOAN] = loan_cost_cents
    return groups


def profit(sale_price_cents: int, total_cost_cents: int) -> int:
    """Below 0 is a loss."""
    return sale_price_cents - total_cost_cents


def return_on_cost(profit_cents: int, total_cost_cents: int) -> Fraction | None:
    """Profit / total cost, exactly. Empty when the total cost is 0."""
    if total_cost_cents == 0:
        return None
    return Fraction(profit_cents, total_cost_cents)


def days_held(purchase_date: dt.date, end: dt.date) -> int:
    """From the purchase date to the sale date, or to today while unsold. A same-day sale is 0."""
    return (end - purchase_date).days


def break_even(total_cost_cents: int) -> int:
    """The sale price that makes no profit and no loss: the total cost so far."""
    return total_cost_cents


def money_tied_up(purchase_price_cents: int, net_expenses_cents: int, loan_cash_cents: int) -> int:
    """The owner's own cash in an unsold car."""
    return purchase_price_cents + net_expenses_cents + loan_cash_cents


@dataclass(frozen=True)
class CarCosts:
    """What the results of one bought car are calculated from."""

    purchase_price_cents: int
    purchase_date: dt.date
    # Expenses - refunds, by category.
    expenses_cents: Mapping[str, int]
    # Interest + lender fees.
    loan_cost_cents: int
    # Lender fees - loan principal received + loan payments made.
    loan_cash_cents: int
    # Both set once sold.
    sale_price_cents: int | None = None
    sale_date: dt.date | None = None


@dataclass(frozen=True)
class CarResults:
    total_cost_cents: int
    cost_by_group: dict[CostGroup, int]
    break_even_cents: int
    days_held: int
    # Only once sold.
    profit_cents: int | None
    # Exact, so round it only when it is shown. Empty while unsold or when the total cost is 0.
    return_on_cost: Fraction | None
    # Only while unsold.
    money_tied_up_cents: int | None


def results(costs: CarCosts, today: dt.date) -> CarResults:
    """All figures of one bought car. Today is the date in APP_TIMEZONE."""
    net_expenses = sum(costs.expenses_cents.values())
    total = total_cost(costs.purchase_price_cents, net_expenses, costs.loan_cost_cents)
    if costs.sale_price_cents is not None and costs.sale_date is not None:
        end = costs.sale_date
        car_profit = profit(costs.sale_price_cents, total)
        car_return = return_on_cost(car_profit, total)
        tied_up = None
    else:
        end = today
        car_profit = car_return = None
        tied_up = money_tied_up(costs.purchase_price_cents, net_expenses, costs.loan_cash_cents)
    return CarResults(
        total_cost_cents=total,
        cost_by_group=cost_by_group(
            costs.purchase_price_cents, costs.expenses_cents, costs.loan_cost_cents
        ),
        break_even_cents=break_even(total),
        days_held=days_held(costs.purchase_date, end),
        profit_cents=car_profit,
        return_on_cost=car_return,
        money_tied_up_cents=tied_up,
    )


def has_results(car: Car) -> bool:
    """Cars in bidding or lost were not bought, so they never count in cost or profit."""
    return car.stage in PURCHASED_STAGES


def results_of_cars(db: Session, cars: Iterable[Car], today: dt.date) -> dict[int, CarResults]:
    """The results of many cars by car id, with one query for all their expenses.

    Cars in bidding or lost are left out.
    """
    bought = [car for car in cars if has_results(car)]
    if not bought:
        return {}
    signed = case((Expense.is_refund, -Expense.amount_cents), else_=Expense.amount_cents)
    rows = db.execute(
        select(Expense.car_id, Expense.category, func.sum(signed))
        .where(Expense.car_id.in_([car.id for car in bought]))
        .group_by(Expense.car_id, Expense.category)
    )
    expenses: dict[int, dict[str, int]] = {car.id: {} for car in bought}
    for car_id, category, cents in rows:
        expenses[car_id][category] = cents

    return {car.id: results(costs_of(car, expenses[car.id]), today) for car in bought}


def costs_of(car: Car, expenses_cents: Mapping[str, int]) -> CarCosts:
    # The database makes sure a bought car has its purchase, and a sold car its sale.
    assert car.purchase_price_cents is not None and car.purchase_date is not None
    return CarCosts(
        purchase_price_cents=car.purchase_price_cents,
        purchase_date=car.purchase_date,
        expenses_cents=expenses_cents,
        # Loans come in Phase 2.
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=car.sale_price_cents,
        sale_date=car.sale_date,
    )
