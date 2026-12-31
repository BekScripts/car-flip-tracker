"""What a car cost and what it earned. The rules are in "Costs of a car" and "Results" in
docs/domain.md.

Every screen and report gets its figures from here. The calculations are plain functions without
database access. Only results_of_cars reads the database: the expenses and the loans of any
number of cars, in a few queries. And sale_on, for what a sale on a date would bring.
"""

import datetime as dt
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from enum import StrEnum
from fractions import Fraction

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.loans import (
    CarLoanFigures,
    CarPayoff,
    Payment,
    car_loan_figures,
    car_payoffs,
    follow,
    loans_of_cars,
    payments_of,
    terms_of,
)
from app.models import PURCHASED_STAGES, Car, Expense, ExpenseCategory, Loan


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
    # Interest + lender fees + anything paid above the payoff amount.
    loan_cost_cents: int
    # Lender fees - loan principal received + loan payments made.
    loan_cash_cents: int
    # Both set once sold.
    sale_price_cents: int | None = None
    sale_date: dt.date | None = None
    # Expenses - refunds dated on or after the sale date, such as selling fees.
    expenses_since_sale_cents: int = 0
    # Paid toward the car's loans on or after its sale date, and what is still owed on them.
    loan_paid_since_sale_cents: int = 0
    loan_owed_cents: int = 0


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
    # Only once sold: what the sale leaves once the car's costs since then and its loans are paid.
    cash_left_cents: int | None


def cash_left(
    sale_price_cents: int,
    expenses_since_sale_cents: int,
    loan_paid_since_sale_cents: int,
    loan_owed_cents: int,
) -> int:
    """The sale price - expenses and loan payments from the sale date on - the loans still owed.

    Minus the money tied up in the car just before the sale, it is the profit.
    """
    return (
        sale_price_cents - expenses_since_sale_cents - loan_paid_since_sale_cents - loan_owed_cents
    )


def results(costs: CarCosts, today: dt.date) -> CarResults:
    """All figures of one bought car. Today is the date in APP_TIMEZONE."""
    net_expenses = sum(costs.expenses_cents.values())
    total = total_cost(costs.purchase_price_cents, net_expenses, costs.loan_cost_cents)
    if costs.sale_price_cents is not None and costs.sale_date is not None:
        end = costs.sale_date
        car_profit = profit(costs.sale_price_cents, total)
        car_return = return_on_cost(car_profit, total)
        tied_up = None
        left = cash_left(
            costs.sale_price_cents,
            costs.expenses_since_sale_cents,
            costs.loan_paid_since_sale_cents,
            costs.loan_owed_cents,
        )
    else:
        end = today
        car_profit = car_return = left = None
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
        cash_left_cents=left,
    )


def has_results(car: Car) -> bool:
    """Cars in bidding or lost were not bought, so they never count in cost or profit."""
    return car.stage in PURCHASED_STAGES


def results_of_cars(db: Session, cars: Iterable[Car], today: dt.date) -> dict[int, CarResults]:
    """The results of many cars by car id, with one query for all their expenses and loans.

    Cars in bidding or lost are left out. Loans count on today's date, so a sold car whose loan
    is still open keeps gathering interest until it is paid off.
    """
    bought = [car for car in cars if has_results(car)]
    if not bought:
        return {}
    signed = case((Expense.is_refund, -Expense.amount_cents), else_=Expense.amount_cents)
    since_sale = case((Expense.date >= Car.sale_date, signed), else_=0)
    rows = db.execute(
        select(Expense.car_id, Expense.category, func.sum(signed), func.sum(since_sale))
        .join(Expense.car)
        .where(Expense.car_id.in_([car.id for car in bought]))
        .group_by(Expense.car_id, Expense.category)
    )
    expenses: dict[int, dict[str, int]] = {car.id: {} for car in bought}
    expenses_since_sale = dict.fromkeys(expenses, 0)
    for car_id, category, cents, cents_since_sale in rows:
        expenses[car_id][category] = cents
        expenses_since_sale[car_id] += cents_since_sale
    loans = car_loan_figures(
        db,
        [car.id for car in bought],
        today,
        {car.id: car.sale_date for car in bought if car.sale_date is not None},
    )

    return {
        car.id: results(
            costs_of(car, expenses[car.id], expenses_since_sale[car.id], loans[car.id]), today
        )
        for car in bought
    }


def costs_of(
    car: Car,
    expenses_cents: Mapping[str, int],
    expenses_since_sale_cents: int,
    loans: CarLoanFigures,
) -> CarCosts:
    # The database makes sure a bought car has its purchase, and a sold car its sale.
    assert car.purchase_price_cents is not None and car.purchase_date is not None
    return CarCosts(
        purchase_price_cents=car.purchase_price_cents,
        purchase_date=car.purchase_date,
        expenses_cents=expenses_cents,
        loan_cost_cents=loans.loan_cost_cents,
        loan_cash_cents=loans.loan_cash_cents,
        sale_price_cents=car.sale_price_cents,
        sale_date=car.sale_date,
        expenses_since_sale_cents=expenses_since_sale_cents,
        loan_paid_since_sale_cents=loans.paid_since_sale_cents,
        loan_owed_cents=loans.owed_cents,
    )


# A sale at any price, before it is recorded


@dataclass(frozen=True)
class SaleFigures:
    """What the results of a sold car say about its sale."""

    # Below 0 is a loss.
    profit_cents: int
    # Exact, so round it only when it is shown. Empty when the total cost is 0.
    return_on_cost: Fraction | None
    cash_left_cents: int


def figures_of_sale(costs: CarCosts, price_cents: int, on: dt.date) -> SaleFigures:
    """The results of the car once sold at the price on the date, with nothing else changed."""
    sold = results(replace(costs, sale_price_cents=price_cents, sale_date=on), on)
    # A sold car always has a profit and cash left.
    assert sold.profit_cents is not None and sold.cash_left_cents is not None
    return SaleFigures(sold.profit_cents, sold.return_on_cost, sold.cash_left_cents)


@dataclass(frozen=True)
class SaleOn:
    """What recording a sale on a date would make the results say today, at any price. Worked out
    once by sale_on, so trying many prices needs no more queries.
    """

    on: dt.date
    # The costs of the car with a sale on the date that leaves its loans as they are.
    costs: CarCosts
    # What pays off the car's share of each of its loans then, as GET /cars/{id}/payoffs says.
    payoffs: Mapping[int, CarPayoff]
    # The costs with a sale that also pays off those shares. Empty when nothing is owed, or when a
    # sale on the date cannot pay them off.
    costs_with_payoff: CarCosts | None

    @property
    def break_even_cents(self) -> int:
        return results(self.costs, self.on).break_even_cents

    @property
    def loan_payoff_cents(self) -> int:
        return sum(payoff.cents for payoff in self.payoffs.values())

    def at(self, price_cents: int) -> SaleFigures:
        """Without paying off the loans: what is still owed comes off the cash left."""
        return figures_of_sale(self.costs, price_cents, self.on)

    def at_with_payoff(self, price_cents: int) -> SaleFigures | None:
        """Paying off the loans with the sale. Empty when nothing is owed, or when it cannot.

        On a loan shared by several cars this can be a cent apart from at() for each such loan:
        the results round what the cars owe together, so that they add up to the loan, while a
        payoff is a real payment of the car's own share, rounded on its own.
        """
        if self.costs_with_payoff is None:
            return None
        return figures_of_sale(self.costs_with_payoff, price_cents, self.on)


def loan_figures_with_payoffs(
    loans: Iterable[Loan],
    car_id: int,
    on: dt.date,
    payoffs: Mapping[int, CarPayoff],
    today: dt.date,
) -> CarLoanFigures:
    """The car's loan figures as car_loan_figures gives them today for a car sold on the date, once
    the payoffs are paid for the car on that date, after the payments already on that day. That is
    what recording a sale with pay_off_loans does.
    """
    totals = [0, 0, 0, 0]
    for loan in loans:
        payments = payments_of(loan)
        if loan.id in payoffs:
            payments.append(Payment(on, payoffs[loan.id].cents, car_id))
        status = follow(terms_of(loan), payments, today)
        cost, cash, owed = (
            status.loan_cost_by_car(),
            status.loan_cash_by_car(),
            status.payoff_by_car(),
        )
        if car_id not in cost:
            continue
        paid_since_sale = sum(
            split.parts[car_id].amount_cents
            for split in status.payments
            if car_id in split.parts and split.payment.date >= on
        )
        for i, cents in enumerate([cost[car_id], cash[car_id], paid_since_sale, owed[car_id]]):
            totals[i] += cents
    return CarLoanFigures(*totals)


def sale_on(
    db: Session, car: Car, on: dt.date, today: dt.date, selling_fees_cents: int = 0
) -> SaleOn:
    """What recording a sale of a bought, unsold car on the date would make its results say today,
    in a few queries. The selling fees are an expense dated the date, as when recording the sale.

    The same queries as results_of_cars, with the date as the sale date. Nothing is saved.
    """
    signed = case((Expense.is_refund, -Expense.amount_cents), else_=Expense.amount_cents)
    since_sale = case((Expense.date >= on, signed), else_=0)
    rows = db.execute(
        select(Expense.category, func.sum(signed), func.sum(since_sale))
        .where(Expense.car_id == car.id)
        .group_by(Expense.category)
    )
    expenses: dict[str, int] = {}
    expenses_since_sale = 0
    for category, cents, cents_since_sale in rows:
        expenses[category] = cents
        expenses_since_sale += cents_since_sale
    if selling_fees_cents:
        fees = ExpenseCategory.SELLING_FEES
        expenses[fees] = expenses.get(fees, 0) + selling_fees_cents
        expenses_since_sale += selling_fees_cents
    loans = loans_of_cars(db, [car.id])
    payoffs = car_payoffs(loans, car.id, on)
    without_payoff = car_loan_figures(db, [car.id], today, {car.id: on})[car.id]
    # A payoff is a payment, so recording the sale refuses one after today or before its loan.
    can_pay_off = on <= today and all(loan.start_date <= on for loan in loans if loan.id in payoffs)
    return SaleOn(
        on=on,
        costs=costs_of(car, expenses, expenses_since_sale, without_payoff),
        payoffs=payoffs,
        costs_with_payoff=costs_of(
            car,
            expenses,
            expenses_since_sale,
            loan_figures_with_payoffs(loans, car.id, on, payoffs, today),
        )
        if payoffs and can_pay_off
        else None,
    )
