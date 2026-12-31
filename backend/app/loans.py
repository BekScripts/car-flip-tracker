"""Loan math, worked out from the full payment history every time. See "Loans" in docs/domain.md.

Amounts stay exact in between, as Fractions of cents, and are only rounded when they are shown.
Where a whole is shown in parts, such as a payment split into interest and principal, or the payoff
split between cars, the parts are rounded together so that they add up to the whole.

These are estimates. The lender's statement is the final word.
"""

import calendar
import datetime as dt
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from fractions import Fraction

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Loan, LoanShare
from app.money import Exact, round_cents, split_cents

DAYS_PER_YEAR = 365
BASIS_POINTS = 10_000
# 1000%. Far above any real loan, it bounds the search in apr_from_payment.
MAX_APR_BASIS_POINTS = 100_000


@dataclass(frozen=True)
class Terms:
    """What was agreed with the lender."""

    start_date: dt.date
    apr_basis_points: int
    term_months: int
    monthly_payment_cents: int
    first_due_date: dt.date
    fees_cents: int
    # The principal of each car's share, by car id.
    shares: Mapping[int, int]

    @property
    def principal_cents(self) -> int:
        return sum(self.shares.values())


@dataclass(frozen=True)
class Payment:
    date: dt.date
    amount_cents: int
    # Set when the payment is for this car's share only.
    car_id: int | None = None


# Paying for a loan


def _exact_monthly_payment(
    principal_cents: int, apr_basis_points: int, term_months: int
) -> Fraction:
    rate = Fraction(apr_basis_points, BASIS_POINTS * 12)
    if rate == 0:
        return Fraction(principal_cents, term_months)
    growth = (1 + rate) ** term_months
    return principal_cents * rate * growth / (growth - 1)


def monthly_payment(principal_cents: int, apr_basis_points: int, term_months: int) -> int:
    """The usual fixed payment that pays off the principal in the term, at APR / 12 a month.

    Interest is really counted by the day, so the final payment comes out slightly different.
    """
    return round_cents(_exact_monthly_payment(principal_cents, apr_basis_points, term_months))


def apr_from_payment(principal_cents: int, monthly_payment_cents: int, term_months: int) -> int:
    """The lowest APR in basis points whose monthly payment, in cents, is the given one.

    When no APR gives exactly that payment, the one whose exact payment is closest.
    """

    def payment(apr: int) -> Fraction:
        return _exact_monthly_payment(principal_cents, apr, term_months)

    # Rounded to the cent like the payment was: 1,000.00 over 3 months without interest is 333.33
    # a month, and over 7 months 142.86, both at 0%.
    def shown(apr: int) -> int:
        return round_cents(payment(apr))

    if shown(0) > monthly_payment_cents:
        raise ValueError("the payments do not even add up to the principal")
    if shown(MAX_APR_BASIS_POINTS) < monthly_payment_cents:
        raise ValueError("the payment means an APR above 1000%")
    # The payment grows with the APR. Find the lowest APR whose payment is at least the given one.
    low, high = 0, MAX_APR_BASIS_POINTS
    while low < high:
        middle = (low + high) // 2
        if shown(middle) >= monthly_payment_cents:
            high = middle
        else:
            low = middle + 1
    if shown(low) == monthly_payment_cents:
        return low
    if monthly_payment_cents - payment(low - 1) <= payment(low) - monthly_payment_cents:
        return low - 1
    return low


def interest(principal: Exact, apr_basis_points: int, days: int) -> Fraction:
    """Simple daily interest: principal x APR / 365 x days, also in leap years. Not rounded."""
    return Fraction(principal) * apr_basis_points / (BASIS_POINTS * DAYS_PER_YEAR) * days


def add_months(day: dt.date, months: int) -> dt.date:
    """The same day of the month, or the last day of a shorter month."""
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    return dt.date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def due_dates(terms: Terms) -> list[dt.date]:
    return [add_months(terms.first_due_date, n) for n in range(terms.term_months)]


# Following the payments


@dataclass(frozen=True)
class PaymentPart:
    """What one payment did to one car's share. Exact amounts."""

    car_id: int
    amount_cents: int
    interest: Fraction
    principal: Fraction
    # Paid above the payoff amount. It counts as loan cost.
    overpaid: Fraction

    def shown(self) -> tuple[int, int, int]:
        """Interest, principal and overpaid in cents, adding up to the amount."""
        parts = split_cents(self.amount_cents, [self.interest, self.principal, self.overpaid])
        return parts[0], parts[1], parts[2]


@dataclass
class ShareBalance:
    """One car's share, as if it were its own small loan, at the date it was last brought to."""

    car_id: int
    principal_cents: int
    # Its part of the lender fees, in proportion to the original principal.
    fees_cents: int
    since: dt.date
    principal_left: Fraction
    unpaid_interest: Fraction = Fraction(0)
    # All interest counted so far, paid or not.
    interest: Fraction = Fraction(0)
    interest_paid: Fraction = Fraction(0)
    overpaid: Fraction = Fraction(0)
    paid_cents: int = 0

    @property
    def payoff(self) -> Fraction:
        return self.principal_left + self.unpaid_interest

    @property
    def paid_off(self) -> bool:
        """Paying the payoff amount shown can leave less than half a cent, which is not owed."""
        return round_cents(self.payoff) == 0

    @property
    def owed(self) -> Fraction:
        """The payoff, without the bit under half a cent that a paid off share does not owe."""
        return Fraction(0) if self.paid_off else self.payoff

    @property
    def loan_cost(self) -> Fraction:
        return self.fees_cents + self.interest + self.overpaid

    @property
    def cash_cents(self) -> int:
        """Lender fees - principal received + payments made: the owner's own cash."""
        return self.fees_cents - self.principal_cents + self.paid_cents

    def count_interest(self, apr_basis_points: int, day: dt.date) -> None:
        """Add the interest up to the day. Unpaid interest earns none, and a paid off share none."""
        if day <= self.since:
            return
        if not self.paid_off:
            added = interest(self.principal_left, apr_basis_points, (day - self.since).days)
            self.unpaid_interest += added
            self.interest += added
        self.since = day

    def pay(self, cents: int) -> PaymentPart:
        """Unpaid interest first, then principal. The rest is overpaid."""
        to_interest = min(Fraction(cents), self.unpaid_interest)
        to_principal = min(cents - to_interest, self.principal_left)
        overpaid = cents - to_interest - to_principal
        self.unpaid_interest -= to_interest
        self.interest_paid += to_interest
        self.principal_left -= to_principal
        self.overpaid += overpaid
        self.paid_cents += cents
        return PaymentPart(self.car_id, cents, to_interest, to_principal, overpaid)


@dataclass(frozen=True)
class PaymentSplit:
    payment: Payment
    # By car id. Only the cars the payment went to.
    parts: dict[int, PaymentPart]


def shown_parts(exact: Mapping[int, Fraction]) -> dict[int, int]:
    """Round a whole that is made of parts by car, so that the shown parts add up to it."""
    total = round_cents(sum(exact.values(), Fraction(0)))
    if total == 0:
        return dict.fromkeys(exact, 0)
    return dict(zip(exact, split_cents(total, list(exact.values())), strict=True))


@dataclass(frozen=True)
class LoanStatus:
    """A loan on a date, from the payments made up to then."""

    terms: Terms
    on: dt.date
    shares: dict[int, ShareBalance]
    payments: list[PaymentSplit]

    @property
    def paid_cents(self) -> int:
        return sum(split.payment.amount_cents for split in self.payments)

    @property
    def payoff_cents(self) -> int:
        """What it takes to pay off the whole loan on this date."""
        return round_cents(sum((share.owed for share in self.shares.values()), Fraction(0)))

    def payoff_by_car(self) -> dict[int, int]:
        return shown_parts({car: share.owed for car, share in self.shares.items()})

    def principal_left_by_car(self) -> dict[int, int]:
        return shown_parts({car: share.principal_left for car, share in self.shares.items()})

    def interest_by_car(self) -> dict[int, int]:
        """All interest counted up to this date, paid or not."""
        return shown_parts({car: share.interest for car, share in self.shares.items()})

    def loan_cost_by_car(self) -> dict[int, int]:
        """Interest, lender fees and anything paid above the payoff amount.

        Worked out as each car's cash put into the loan plus its part of the payoff shown, which
        is the same amount: fees + payments - principal + principal left + unpaid interest. So it
        is always the cash plus what is still owed, and the cash left after a sale minus the cash
        tied up is the profit to the cent. Rounding each car's cost on its own could make it a
        cent off from that when several cars share a loan. A paid off share owes nothing, so its
        cost is exactly the cash put into it: the bit under half a cent left is not owed.
        """
        owed = self.payoff_by_car()
        return {car: share.cash_cents + owed[car] for car, share in self.shares.items()}

    def loan_cash_by_car(self) -> dict[int, int]:
        """Lender fees - loan principal received + loan payments made: the owner's own cash."""
        return {car: share.cash_cents for car, share in self.shares.items()}


def follow(terms: Terms, payments: Iterable[Payment], on: dt.date) -> LoanStatus:
    """Apply the payments made up to the date, oldest first, and count interest up to the date.

    Payments on the same day are applied in the order given.
    """
    if not terms.shares:
        raise ValueError("a loan needs at least one car")
    car_ids = list(terms.shares)
    principals = [terms.shares[car] for car in car_ids]
    fees = split_cents(terms.fees_cents, principals)
    shares = {
        car: ShareBalance(car, principal, fee, terms.start_date, Fraction(principal))
        for car, principal, fee in zip(car_ids, principals, fees, strict=True)
    }
    splits = []
    for payment in sorted((p for p in payments if p.date <= on), key=lambda p: p.date):
        for share in shares.values():
            share.count_interest(terms.apr_basis_points, payment.date)
        if payment.car_id is not None:
            if payment.car_id not in shares:
                raise ValueError(f"car {payment.car_id} is not in this loan")
            amounts = {payment.car_id: payment.amount_cents}
        else:
            amounts = split_payment(payment.amount_cents, shares)
        parts = {car: shares[car].pay(cents) for car, cents in amounts.items() if cents}
        splits.append(PaymentSplit(payment, parts))
    for share in shares.values():
        share.count_interest(terms.apr_basis_points, on)
    return LoanStatus(terms, on, shares, splits)


def split_payment(cents: int, shares: Mapping[int, ShareBalance]) -> dict[int, int]:
    """Split a payment between the shares still open, in proportion to their payoff amounts.

    Once every share is paid off, the payment is overpaid, and split by the original principal.
    """
    open_shares = {car: share.payoff for car, share in shares.items() if not share.paid_off}
    weights = open_shares or {car: Fraction(share.principal_cents) for car, share in shares.items()}
    return dict(zip(weights, split_cents(cents, list(weights.values())), strict=True))


# What is due


@dataclass(frozen=True)
class Due:
    date: dt.date
    amount_cents: int


def paid_toward_schedule(payments: Iterable[Payment], on: dt.date) -> int:
    """Normal payments made up to the date.

    Payments for one car do not count toward what is due: paying off a sold car's share does not
    pay the next months of the loan in advance.
    """
    return sum(p.amount_cents for p in payments if p.car_id is None and p.date <= on)


def overdue_cents(terms: Terms, payments: Sequence[Payment], on: dt.date) -> int:
    """What was due before the date and is still unpaid. After the last due date, all of it."""
    status = follow(terms, payments, on)
    dates = due_dates(terms)
    past = [day for day in dates if day < on]
    if not past:
        return 0
    if len(past) == len(dates):
        return status.payoff_cents
    due = len(past) * terms.monthly_payment_cents
    return max(0, min(due - paid_toward_schedule(payments, on), status.payoff_cents))


def next_due(terms: Terms, payments: Sequence[Payment], on: dt.date) -> Due | None:
    """The next payment due on or after the date, and how much of it is still to pay.

    Normal payments above what was due count toward the next payments, in order. Payments for one
    car do not. Never more than the payoff amount, and the last payment is whatever is left on its
    date. None when the loan is paid off or its last due date has passed.
    """
    known = [payment for payment in payments if payment.date <= on]
    status = follow(terms, known, on)
    if status.payoff_cents == 0:
        return None
    overdue = overdue_cents(terms, known, on)
    paid = paid_toward_schedule(known, on)
    dates = due_dates(terms)
    for number, day in enumerate(dates, start=1):
        if day < on:
            continue
        left = follow(terms, known, day).payoff_cents - overdue
        if number == len(dates):
            amount = left
        else:
            due_so_far = number * terms.monthly_payment_cents
            amount = min(terms.monthly_payment_cents, due_so_far - paid, left)
        if amount > 0:
            return Due(day, amount)
    return None


# Loan cost and loan cash for the profit calculations


@dataclass(frozen=True)
class CarLoanFigures:
    # Interest + lender fees + anything paid above the payoff amount.
    loan_cost_cents: int = 0
    # Lender fees - loan principal received + loan payments made.
    loan_cash_cents: int = 0
    # Paid toward the car's shares on or after its sale date. Only for a sold car.
    paid_since_sale_cents: int = 0
    # The payoff of the car's shares still owed on the date.
    owed_cents: int = 0


def terms_of(loan: Loan) -> Terms:
    return Terms(
        start_date=loan.start_date,
        apr_basis_points=loan.apr_basis_points,
        term_months=loan.term_months,
        monthly_payment_cents=loan.monthly_payment_cents,
        first_due_date=loan.first_due_date,
        fees_cents=loan.fees_cents,
        shares={share.car_id: share.principal_cents for share in loan.shares},
    )


def payments_of(loan: Loan) -> list[Payment]:
    """Oldest first, and in the order they were added on the same day."""
    return [
        Payment(payment.date, payment.amount_cents, payment.car_id)
        for payment in sorted(loan.payments, key=lambda payment: (payment.date, payment.id))
    ]


def with_shares(found: Iterable[Loan]) -> list[Loan]:
    """Leave out a loan that was deleted after it was read and before its shares were. A saved loan
    always has a share."""
    return [loan for loan in found if loan.shares]


def loans_of_cars(db: Session, car_ids: Iterable[int]) -> list[Loan]:
    """Every loan with a share of one of the cars, with all shares and payments loaded."""
    query = (
        select(Loan)
        .where(Loan.shares.any(LoanShare.car_id.in_(list(car_ids))))
        .order_by(Loan.start_date, Loan.id)
        .options(selectinload(Loan.shares), selectinload(Loan.payments))
    )
    return with_shares(db.scalars(query))


def car_loan_figures(
    db: Session,
    car_ids: Iterable[int],
    on: dt.date,
    sale_dates: Mapping[int, dt.date] | None = None,
) -> dict[int, CarLoanFigures]:
    """The loan figures of each car on the date, over all its loans. Zero without a loan.

    Sale dates, by car id, are for what was paid toward a sold car's shares since its sale.
    """
    wanted = set(car_ids)
    sale_dates = sale_dates or {}
    totals = {car: [0, 0, 0, 0] for car in wanted}
    for loan in loans_of_cars(db, wanted):
        status = follow(terms_of(loan), payments_of(loan), on)
        cost, cash, owed = (
            status.loan_cost_by_car(),
            status.loan_cash_by_car(),
            status.payoff_by_car(),
        )
        for car in wanted & cost.keys():
            sold = sale_dates.get(car)
            paid_since_sale = sum(
                split.parts[car].amount_cents
                for split in status.payments
                if sold is not None and car in split.parts and split.payment.date >= sold
            )
            for i, cents in enumerate([cost[car], cash[car], paid_since_sale, owed[car]]):
                totals[car][i] += cents
    return {car: CarLoanFigures(*values) for car, values in totals.items()}


@dataclass(frozen=True)
class CarPayoff:
    cents: int
    # Paid toward the car's share after the date, that would be above the payoff amount once the
    # share is paid off on the date. It would count as loan cost, such as a payment recorded
    # before a sale that is dated earlier.
    later_overpaid_cents: int


def later_overpaid(terms: Terms, payments: Sequence[Payment], payoff: Payment) -> int:
    """What the car's parts of the payments after the payoff would overpay, with the payoff made.

    The payoff comes after the payments already on its day.
    """
    car_id, on = payoff.car_id, payoff.date
    later = [payment for payment in payments if payment.date > on]
    if car_id is None or not later:
        return 0
    earlier = [payment for payment in payments if payment.date <= on]
    status = follow(terms, [*earlier, payoff, *later], max(payment.date for payment in later))
    return round_cents(
        sum(
            (
                split.parts[car_id].overpaid
                for split in status.payments
                if split.payment.date > on and car_id in split.parts
            ),
            Fraction(0),
        )
    )


def car_payoffs(
    loans: Iterable[Loan], car_id: int, on: dt.date, leave_out: Collection[int] = ()
) -> dict[int, CarPayoff]:
    """What pays off the car's share of each loan on the date, by loan id. Only open shares.

    Payments with an id in leave_out are not counted, such as a payoff that moves to another date.
    Each share is rounded on its own, half up, so paying it always leaves the share paid off.
    """
    payoffs = {}
    for loan in loans:
        terms = terms_of(loan)
        payments = [
            Payment(payment.date, payment.amount_cents, payment.car_id)
            for payment in sorted(loan.payments, key=lambda payment: (payment.date, payment.id))
            if payment.id not in leave_out
        ]
        share = follow(terms, payments, on).shares.get(car_id)
        if share is not None and not share.paid_off:
            cents = round_cents(share.payoff)
            payoffs[loan.id] = CarPayoff(
                cents, later_overpaid(terms, payments, Payment(on, cents, car_id))
            )
    return payoffs
