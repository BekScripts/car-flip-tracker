"""Loan math. Most examples use 7.30% APR, because 7.30% / 365 is exactly 0.02% a day: interest is
then 2 cents a day for every 100 dollars, and the arithmetic in the comments stays short.
"""

import datetime as dt
import random
from fractions import Fraction

import pytest

from app.loans import (
    Due,
    Payment,
    Terms,
    add_months,
    apr_from_payment,
    due_dates,
    follow,
    interest,
    monthly_payment,
    next_due,
    overdue_cents,
)
from app.money import round_cents

D = dt.date
START = D(2026, 1, 1)
FIRST_DUE = D(2026, 2, 1)


def terms(
    shares: dict[int, int] | None = None,
    apr: int = 730,
    payment: int = 30_000,
    term: int = 36,
    fees: int = 0,
    start: dt.date = START,
    first_due: dt.date = FIRST_DUE,
) -> Terms:
    return Terms(
        start_date=start,
        apr_basis_points=apr,
        term_months=term,
        monthly_payment_cents=payment,
        first_due_date=first_due,
        fees_cents=fees,
        shares=shares or {1: 1_000_000},
    )


# Monthly payment and APR


@pytest.mark.parametrize(
    ("principal", "apr", "term", "payment"),
    [
        # 10,000.00 at 7.25% for 60 months: 199.19, as any loan calculator says.
        (1_000_000, 725, 60, 19_919),
        # 25,000.00 at 9.99% for 72 months: 463.02.
        (2_500_000, 999, 72, 46_302),
        # No interest: 1,200.00 / 12 = 100.00.
        (120_000, 0, 12, 10_000),
        # No interest, not even: 1,000.00 / 3 = 333.333... shown as 333.33.
        (100_000, 0, 3, 33_333),
    ],
)
def test_monthly_payment(principal: int, apr: int, term: int, payment: int) -> None:
    assert monthly_payment(principal, apr, term) == payment


@pytest.mark.parametrize(
    ("principal", "payment", "term", "apr"),
    [
        (1_000_000, 19_919, 60, 725),
        (2_500_000, 46_302, 72, 999),
        (120_000, 10_000, 12, 0),
        # 210.00 a month instead of 199.19: 9.49% gives 209.9697 and 9.50% gives 210.0186, closer.
        (1_000_000, 21_000, 60, 950),
    ],
)
def test_apr_from_payment(principal: int, payment: int, term: int, apr: int) -> None:
    assert apr_from_payment(principal, payment, term) == apr


@pytest.mark.parametrize(("principal", "term"), [(100_000, 3), (100_000, 7), (250_001, 36)])
def test_apr_from_payment_without_interest(principal: int, term: int) -> None:
    # 1,000.00 over 3 months is 333.33 a month, which adds up to 999.99: the payment was rounded
    # down by a third of a cent, and that is still 0%. Over 7 months it is 142.857..., rounded up
    # to 142.86, which is closer to the exact payment at 0.01%, but 0% gives it too.
    payment = monthly_payment(principal, 0, term)

    assert apr_from_payment(principal, payment, term) == 0


def test_apr_from_payment_round_trips() -> None:
    rng = random.Random(15)
    for _ in range(200):
        principal = rng.randrange(50_000, 5_000_000)
        apr = rng.randrange(0, 3_000)
        term = rng.randrange(6, 85)
        payment = monthly_payment(principal, apr, term)
        found = apr_from_payment(principal, payment, term)
        # Neighbouring APRs can give the same payment in cents, but never a different one.
        assert monthly_payment(principal, found, term) == payment


@pytest.mark.parametrize(
    ("principal", "payment", "term", "message"),
    [
        (1_000_000, 10_000, 60, "do not even add up to the principal"),
        (1_000_000, 900_000, 60, "above 1000%"),
    ],
)
def test_apr_from_an_impossible_payment(
    principal: int, payment: int, term: int, message: str
) -> None:
    with pytest.raises(ValueError, match=message):
        apr_from_payment(principal, payment, term)


# Interest and dates


def test_interest_is_simple_and_daily() -> None:
    # 10,000.00 x 7.30% / 365 = 2.00 a day, so 31 days is 62.00.
    assert interest(1_000_000, 730, 31) == 6_200
    # 9,762.00 x 0.0002 x 28 = 54.6672, kept exact.
    assert interest(976_200, 730, 28) == Fraction(546_672, 100)
    assert interest(1_000_000, 0, 31) == 0


def test_leap_year() -> None:
    loan = terms(start=D(2027, 12, 31), first_due=D(2028, 1, 31))
    # Still / 365 in a leap year, and February 29 counts: 28 Feb to 1 Mar 2028 is 2 days, 4.00.
    february = follow(loan, [], D(2028, 3, 1)).shares[1].interest
    before = follow(loan, [], D(2028, 2, 28)).shares[1].interest
    assert february - before == 400
    # 28 Feb to 1 Mar 2027 is 1 day, 2.00.
    assert interest(1_000_000, 730, (D(2027, 3, 1) - D(2027, 2, 28)).days) == 200
    # A whole leap year is 366 days: 366 x 2.00 = 732.00, a little more than 7.30%.
    assert follow(loan, [], D(2028, 12, 31)).shares[1].interest == 73_200


@pytest.mark.parametrize(
    ("day", "months", "expected"),
    [
        (D(2026, 1, 15), 1, D(2026, 2, 15)),
        (D(2026, 1, 31), 1, D(2026, 2, 28)),
        (D(2028, 1, 31), 1, D(2028, 2, 29)),
        (D(2026, 1, 31), 2, D(2026, 3, 31)),
        (D(2026, 11, 30), 3, D(2027, 2, 28)),
        (D(2026, 12, 5), 13, D(2028, 1, 5)),
    ],
)
def test_add_months_keeps_the_day_or_takes_the_last(
    day: dt.date, months: int, expected: dt.date
) -> None:
    assert add_months(day, months) == expected


def test_due_dates_keep_the_first_due_day() -> None:
    loan = terms(term=4, first_due=D(2026, 1, 31))

    assert due_dates(loan) == [D(2026, 1, 31), D(2026, 2, 28), D(2026, 3, 31), D(2026, 4, 30)]


# Worked examples


def test_one_car() -> None:
    loan = terms()
    payments = [Payment(D(2026, 2, 1), 30_000), Payment(D(2026, 3, 1), 30_000)]

    status = follow(loan, payments, D(2026, 3, 1))

    # 1 Feb: 31 days x 2.00 = 62.00 interest, so 300.00 - 62.00 = 238.00 goes to principal.
    #   Principal left: 10,000.00 - 238.00 = 9,762.00.
    # 1 Mar: 28 days x 9,762.00 x 0.0002 = 54.6672 interest, shown as 54.67.
    #   300.00 - 54.6672 = 245.3328 to principal, shown as 245.33.
    #   Principal left: 9,762.00 - 245.3328 = 9,516.6672, shown as 9,516.67.
    assert [split.parts[1].shown() for split in status.payments] == [
        (6_200, 23_800, 0),
        (5_467, 24_533, 0),
    ]
    assert status.payoff_cents == 951_667
    assert status.payoff_by_car() == {1: 951_667}
    # Loan cost: 62.00 + 54.6672 = 116.6672, shown as 116.67.
    assert status.loan_cost_by_car() == {1: 11_667}
    # Loan cash: no fees, 10,000.00 received and 600.00 paid back: -9,400.00.
    assert status.loan_cash_by_car() == {1: -940_000}

    # Two weeks on, 14 days x 9,516.6672 x 0.0002 = 26.64666816 of interest is unpaid.
    # Payoff: 9,516.6672 + 26.64666816 = 9,543.31386816, shown as 9,543.31.
    assert follow(loan, payments, D(2026, 3, 15)).payoff_cents == 954_331


def test_two_cars_with_fees() -> None:
    loan = terms(shares={1: 600_000, 2: 400_000}, payment=50_000, fees=15_000)

    status = follow(loan, [Payment(D(2026, 1, 31), 50_000)], D(2026, 1, 31))

    # Fees of 150.00 by principal: 6,000 : 4,000 is 90.00 and 60.00.
    assert {car: share.fees_cents for car, share in status.shares.items()} == {
        1: 9_000,
        2: 6_000,
    }
    # 30 days of interest: car 1, 6,000.00 x 0.0002 x 30 = 36.00. Car 2, 4,000 x ... = 24.00.
    # Payoffs 6,036.00 and 4,024.00 out of 10,060.00. The payment is split the same way:
    #   500.00 x 6,036 / 10,060 = 300.00 and 500.00 x 4,024 / 10,060 = 200.00.
    # Car 1: 36.00 interest and 264.00 principal, leaving 5,736.00.
    # Car 2: 24.00 interest and 176.00 principal, leaving 3,824.00.
    [split] = status.payments
    assert {car: part.shown() for car, part in split.parts.items()} == {
        1: (3_600, 26_400, 0),
        2: (2_400, 17_600, 0),
    }
    assert status.principal_left_by_car() == {1: 573_600, 2: 382_400}
    # Loan cost: fees and interest. Car 1, 90.00 + 36.00. Car 2, 60.00 + 24.00.
    assert status.loan_cost_by_car() == {1: 12_600, 2: 8_400}
    # Loan cash: fees - principal + payments. Car 1, 90 - 6,000 + 300. Car 2, 60 - 4,000 + 200.
    assert status.loan_cash_by_car() == {1: -561_000, 2: -374_000}


def test_early_payoff_of_one_car() -> None:
    loan = terms(shares={1: 600_000, 2: 400_000}, payment=50_000, fees=15_000)
    payments = [Payment(D(2026, 1, 31), 50_000)]
    # As in test_two_cars_with_fees. Car 1 sells on 15 Feb. 15 days x 5,736.00 x 0.0002 = 17.208,
    # so its payoff is 5,736.00 + 17.208 = 5,753.208, shown as 5,753.21.
    assert follow(loan, payments, D(2026, 2, 15)).payoff_by_car()[1] == 575_321
    payments.append(Payment(D(2026, 2, 15), 575_321, car_id=1))
    # The next payment all goes to car 2, the only open share. 1 Mar is 29 days after 31 Jan:
    #   3,824.00 x 0.0002 x 29 = 22.1792 interest, and 300.00 - 22.1792 = 277.8208 principal.
    payments.append(Payment(D(2026, 3, 1), 30_000))

    status = follow(loan, payments, D(2026, 6, 1))

    car_1, car_2 = status.shares[1], status.shares[2]
    assert (car_1.principal_left, car_1.unpaid_interest) == (0, 0)
    assert status.payments[2].parts.keys() == {2}
    assert status.payments[2].parts[2].shown() == (2_218, 27_782, 0)
    # Car 1 gathers no more interest after its payoff. Its loan cost is 90.00 fees
    # + 36.00 + 17.208 interest + 0.002 paid above the payoff = 143.21 exactly.
    assert car_1.loan_cost == 14_321
    # And now that it is paid off, its loan cash is the same:
    # 90.00 - 6,000.00 + 300.00 + 5,753.21 = 143.21.
    assert status.loan_cost_by_car()[1] == status.loan_cash_by_car()[1] == 14_321
    # Car 2 still gathers interest.
    assert car_2.unpaid_interest > 0


def test_late_payment() -> None:
    loan = terms()

    # 300.00 was due on 1 Feb. On 5 Feb it is overdue, and the next one is due on 1 Mar.
    assert overdue_cents(loan, [], D(2026, 2, 1)) == 0
    assert overdue_cents(loan, [], D(2026, 2, 5)) == 30_000
    assert next_due(loan, [], D(2026, 2, 5)) == Due(D(2026, 3, 1), 30_000)

    late = [Payment(D(2026, 2, 11), 30_000)]
    status = follow(loan, late, D(2026, 2, 11))

    # Paid 10 days late, so 41 days x 2.00 = 82.00 of it is interest, and 218.00 principal.
    assert status.payments[0].parts[1].shown() == (8_200, 21_800, 0)
    assert overdue_cents(loan, late, D(2026, 2, 11)) == 0


def test_extra_payment_counts_toward_the_next_ones() -> None:
    loan = terms()
    double = [Payment(D(2026, 2, 1), 60_000)]
    extra = [Payment(D(2026, 2, 1), 45_000)]

    # 600.00 on 1 Feb covers both 1 Feb and 1 Mar, so the next one is due on 1 Apr.
    assert next_due(loan, double, D(2026, 2, 2)) == Due(D(2026, 4, 1), 30_000)
    # 450.00 leaves 150.00 of 1 Mar's payment.
    assert next_due(loan, extra, D(2026, 2, 2)) == Due(D(2026, 3, 1), 15_000)
    # And the extra goes to principal: 600.00 - 62.00 interest = 538.00.
    assert follow(loan, double, D(2026, 2, 1)).payments[0].parts[1].shown() == (6_200, 53_800, 0)


def test_paying_off_one_car_keeps_the_monthly_schedule() -> None:
    loan = terms(shares={1: 600_000, 2: 400_000}, payment=50_000)
    payments = [Payment(D(2026, 2, 1), 50_000)]
    # 1 Feb: 31 days of interest. Car 1, 6,000.00 x 0.0002 x 31 = 37.20. Car 2, 24.80.
    #   The 500.00 is split 6,037.20 : 4,024.80, which is 300.00 : 200.00.
    #   Car 1 has 6,000.00 - (300.00 - 37.20) = 5,737.20 left, car 2 has 3,824.80.
    # 10 Feb: car 1 sells. 9 days x 5,737.20 x 0.0002 = 10.32696, so its payoff is 5,747.52696,
    #   shown as 5,747.53.
    assert follow(loan, payments, D(2026, 2, 10)).payoff_by_car()[1] == 574_753
    payments.append(Payment(D(2026, 2, 10), 574_753, car_id=1))

    # That payoff is not an advance on the loan's monthly payments: 500.00 is still due on 1 Mar.
    assert next_due(loan, payments, D(2026, 2, 10)) == Due(D(2026, 3, 1), 50_000)
    # Not paid by 5 Mar: 2 x 500.00 was due and 500.00 was paid, so 500.00 is overdue.
    assert overdue_cents(loan, payments, D(2026, 3, 5)) == 50_000
    assert next_due(loan, payments, D(2026, 3, 5)) == Due(D(2026, 4, 1), 50_000)
    payments.append(Payment(D(2026, 3, 5), 50_000))
    assert overdue_cents(loan, payments, D(2026, 3, 5)) == 0


def test_nothing_is_due_beyond_the_payoff() -> None:
    loan = terms()
    # 1 Feb: the 300.00 due pays 62.00 interest and 238.00 principal, leaving 9,762.00. A payment
    # for the car of 9,462.00 the same day leaves 300.00, and does not count toward what is due.
    payments = [Payment(D(2026, 2, 1), 30_000), Payment(D(2026, 2, 1), 946_200, car_id=1)]
    # 1 Mar: 28 days x 300.00 x 0.0002 = 1.68 interest, so the payoff of 301.68 is above the
    # 300.00 due.
    assert next_due(loan, payments, D(2026, 2, 2)) == Due(D(2026, 3, 1), 30_000)
    # With 290.00 more paid for the car, 10.00 is left. 1 Mar: 28 days x 10.00 x 0.0002 = 0.056
    # interest, so only the payoff of 10.056, shown as 10.06, is due.
    payments.append(Payment(D(2026, 2, 1), 29_000, car_id=1))
    assert next_due(loan, payments, D(2026, 2, 2)) == Due(D(2026, 3, 1), 1_006)
    assert overdue_cents(loan, payments, D(2026, 3, 2)) == 1_006


def test_zero_interest() -> None:
    loan = terms(shares={1: 120_000}, apr=0, payment=10_000, term=12, fees=2_500)
    payments = [Payment(add_months(FIRST_DUE, n), 10_000) for n in range(3)]

    status = follow(loan, payments, D(2026, 6, 1))

    # 1,200.00 - 3 x 100.00 = 900.00, and no interest however long it takes.
    assert status.payoff_cents == 90_000
    assert all(split.parts[1].shown() == (0, 10_000, 0) for split in status.payments)
    # Only the fees are a cost.
    assert status.loan_cost_by_car() == {1: 2_500}


def test_final_payment_is_slightly_off() -> None:
    # 1,000.00 at 7.30% for 3 months: the usual formula gives 337.40 a month.
    loan = terms(shares={1: 100_000}, payment=monthly_payment(100_000, 730, 3), term=3)
    assert loan.monthly_payment_cents == 33_740
    payments = [Payment(D(2026, 2, 1), 33_740), Payment(D(2026, 3, 1), 33_740)]

    # 1 Feb: 31 days x 1,000.00 x 0.0002 = 6.20 interest, 331.20 principal, 668.80 left.
    # 1 Mar: 28 days x 668.80 x 0.0002 = 3.74528 interest, 333.65472 principal,
    #   335.14528 left.
    # 1 Apr: 31 days x 335.14528 x 0.0002 = 2.0779... interest, so the last payment is
    #   335.14528 + 2.0779007 = 337.2231807, shown as 337.22 instead of 337.40.
    assert next_due(loan, payments, D(2026, 3, 2)) == Due(D(2026, 4, 1), 33_722)

    payments.append(Payment(D(2026, 4, 1), 33_722))
    # Paying the amount shown leaves 0.318 cents, less than half a cent, so the loan is paid off,
    # and that bit gathers no interest.
    status = follow(loan, payments, D(2027, 4, 1))
    assert status.shares[1].paid_off
    assert status.payoff_cents == 0
    assert status.shares[1].unpaid_interest == 0
    assert next_due(loan, payments, D(2026, 4, 2)) is None
    assert overdue_cents(loan, payments, D(2027, 4, 1)) == 0
    # The loan cost, 6.20 + 3.74528 + 2.0779007 = 12.0231807, is shown the same as the cash paid
    # over the principal: 337.40 + 337.40 + 337.22 - 1,000.00 = 12.02.
    assert status.loan_cost_by_car() == status.loan_cash_by_car() == {1: 1_202}


def test_shares_paid_off_at_the_amount_shown_owe_nothing_together() -> None:
    loan = terms(
        shares={1: 687_087, 2: 290_676},
        apr=777,
        payment=75_000,
        term=12,
        start=D(2026, 3, 3),
        first_due=D(2026, 4, 3),
    )
    # Each payment is the payoff shown for one share. Each leaves under half a cent, which is not
    # owed, but together they are more than half a cent.
    payments = [
        Payment(D(2026, 4, 18), 693_815, car_id=1),
        Payment(D(2026, 5, 12), 295_007, car_id=2),
    ]

    status = follow(loan, payments, D(2026, 6, 15))

    assert all(share.paid_off for share in status.shares.values())
    assert sum(share.payoff for share in status.shares.values()) >= Fraction(1, 2)
    assert status.payoff_cents == 0
    assert status.payoff_by_car() == {1: 0, 2: 0}
    assert next_due(loan, payments, D(2026, 6, 15)) is None
    assert overdue_cents(loan, payments, D(2027, 6, 15)) == 0


def test_a_paid_off_share_costs_its_cash_next_to_an_open_one() -> None:
    loan = terms(
        shares={1: 879_245, 2: 448_856},
        apr=777,
        payment=75_000,
        term=12,
        fees=15_000,
        start=D(2026, 3, 3),
        first_due=D(2026, 4, 3),
    )
    # Car 1 sells on May 26 and its share is paid off at the payoff shown, leaving 0.3459 cents.
    payments = [Payment(D(2026, 5, 26), 894_967, car_id=1)]

    status = follow(loan, payments, D(2026, 6, 15))

    # Split in proportion with car 2's cost, its exact cost would come out a cent too high.
    assert status.loan_cost_by_car()[1] == status.loan_cash_by_car()[1] == 25_652


def test_paying_more_than_the_payoff_is_a_loan_cost() -> None:
    loan = terms()

    # Payoff on 1 Feb: 10,000.00 + 62.00 = 10,062.00. Paying 10,100.00 overpays 38.00.
    status = follow(loan, [Payment(D(2026, 2, 1), 1_010_000)], D(2026, 12, 1))

    assert status.payments[0].parts[1].shown() == (6_200, 1_000_000, 3_800)
    assert status.loan_cost_by_car() == {1: 10_000}
    assert status.loan_cash_by_car() == {1: 10_000}
    # Paid off: nothing is due, nothing is overdue and no more interest is counted.
    paid = [Payment(D(2026, 2, 1), 1_010_000)]
    assert next_due(loan, paid, D(2026, 12, 1)) is None
    assert overdue_cents(loan, paid, D(2029, 6, 1)) == 0


def test_a_payment_after_all_is_paid_off_is_split_by_principal() -> None:
    loan = terms(shares={1: 300_000, 2: 100_000})
    payments = [Payment(D(2026, 1, 1), 400_000), Payment(D(2026, 2, 1), 1_000)]

    status = follow(loan, payments, D(2026, 2, 1))

    # Paid off on the start day, with no interest. The 10.00 after that is split 3 : 1.
    assert {car: part.shown() for car, part in status.payments[1].parts.items()} == {
        1: (0, 0, 750),
        2: (0, 0, 250),
    }


def test_a_backdated_payment_changes_what_came_after() -> None:
    loan = terms()
    on_time = [Payment(D(2026, 2, 1), 30_000), Payment(D(2026, 3, 1), 30_000)]
    # The 1 Feb payment was really made on 15 Jan, and added later at the end of the list.
    backdated = [Payment(D(2026, 3, 1), 30_000), Payment(D(2026, 1, 15), 30_000)]

    early = follow(loan, backdated, D(2026, 3, 1))

    # 15 Jan: 14 days x 2.00 = 28.00 interest, 272.00 principal, 9,728.00 left.
    # 1 Mar: 45 days x 9,728.00 x 0.0002 = 87.552 interest, 212.448 principal.
    assert [split.payment.date for split in early.payments] == [D(2026, 1, 15), D(2026, 3, 1)]
    assert [split.parts[1].shown() for split in early.payments] == [
        (2_800, 27_200, 0),
        (8_755, 21_245, 0),
    ]
    # 9,728.00 - 212.448 = 9,515.552, which is less than when paid on time.
    assert early.payoff_cents == 951_555
    assert follow(loan, on_time, D(2026, 3, 1)).payoff_cents == 951_667


def test_after_the_last_due_date_all_of_it_is_overdue() -> None:
    loan = terms(shares={1: 100_000}, payment=33_740, term=3)

    on = D(2026, 5, 1)

    # Nothing paid: 120 days x 1,000.00 x 0.0002 = 24.00, so 1,024.00 is overdue.
    assert overdue_cents(loan, [], on) == 102_400
    assert next_due(loan, [], on) is None


def test_payments_after_the_date_are_left_out() -> None:
    loan = terms()
    payments = [Payment(D(2026, 2, 1), 30_000), Payment(D(2026, 3, 1), 30_000)]

    status = follow(loan, payments, D(2026, 2, 15))

    assert len(status.payments) == 1
    assert status.paid_cents == 30_000


def test_a_payment_for_a_car_outside_the_loan_is_refused() -> None:
    with pytest.raises(ValueError, match="car 7 is not in this loan"):
        follow(terms(), [Payment(D(2026, 2, 1), 100, car_id=7)], D(2026, 3, 1))


# For any history, the parts add up to the whole


def random_history(rng: random.Random) -> tuple[Terms, list[Payment]]:
    cars = rng.randrange(1, 5)
    shares = {car: rng.randrange(1, 2_000_000) for car in range(1, cars + 1)}
    principal = sum(shares.values())
    term = rng.randrange(1, 73)
    apr = rng.choice([0, rng.randrange(1, 4_000)])
    start = D(2024, 1, 1) + dt.timedelta(days=rng.randrange(0, 900))
    loan = Terms(
        start_date=start,
        apr_basis_points=apr,
        term_months=term,
        monthly_payment_cents=monthly_payment(principal, apr, term),
        first_due_date=start + dt.timedelta(days=rng.randrange(1, 60)),
        fees_cents=rng.choice([0, rng.randrange(1, 100_000)]),
        shares=shares,
    )
    payments = []
    for _ in range(rng.randrange(0, 40)):
        payments.append(
            Payment(
                start + dt.timedelta(days=rng.randrange(0, 31 * term + 90)),
                rng.choice([loan.monthly_payment_cents, rng.randrange(1, principal + 1)]),
                rng.choice([None, None, None, rng.choice(list(shares))]),
            )
        )
    return loan, payments


@pytest.mark.parametrize("seed", range(300))
def test_parts_add_up_to_the_whole(seed: int) -> None:
    rng = random.Random(seed)
    loan, payments = random_history(rng)
    on = loan.start_date + dt.timedelta(days=rng.randrange(0, 31 * loan.term_months + 120))

    status = follow(loan, payments, on)

    for split in status.payments:
        assert sum(part.amount_cents for part in split.parts.values()) == split.payment.amount_cents
        for part in split.parts.values():
            assert part.interest + part.principal + part.overpaid == part.amount_cents
            shown = part.shown()
            assert sum(shown) == part.amount_cents
            assert min(shown) >= 0
    assert sum(status.payoff_by_car().values()) == status.payoff_cents
    assert sum(share.fees_cents for share in status.shares.values()) == loan.fees_cents
    assert sum(status.loan_cash_by_car().values()) == (
        loan.fees_cents - loan.principal_cents + status.paid_cents
    )
    for share in status.shares.values():
        principal_paid = sum(
            split.parts[share.car_id].principal
            for split in status.payments
            if share.car_id in split.parts
        )
        assert share.principal_left + principal_paid == share.principal_cents
        assert share.principal_left >= 0
        assert share.unpaid_interest >= 0
        assert share.interest_paid + share.unpaid_interest == share.interest
        assert share.paid_cents == share.interest_paid + principal_paid + share.overpaid
        # Once paid off, the loan cost is the owner's cash put into the loan, give or take the
        # bit under half a cent that was not owed.
        if share.paid_off:
            cash = share.fees_cents - share.principal_cents + share.paid_cents
            assert 0 <= share.loan_cost - cash < Fraction(1, 2)
            assert round_cents(share.loan_cost) == cash
    assert overdue_cents(loan, payments, on) <= status.payoff_cents
    due = next_due(loan, payments, on)
    if due is not None:
        assert due.date >= on
        known = [payment for payment in payments if payment.date <= on]
        assert 0 < due.amount_cents <= follow(loan, known, due.date).payoff_cents


def shared_history(rng: random.Random) -> tuple[Terms, list[Payment], dt.date]:
    """A loan for 1 to 5 cars, with payments, some of them paying off one car's share."""
    cars = rng.randrange(1, 6)
    shares = {car: rng.randrange(1, 2_000_000) for car in range(1, cars + 1)}
    principal = sum(shares.values())
    apr = rng.choice([0, rng.randrange(1, 4_000)])
    start = D(2024, 1, 1) + dt.timedelta(days=rng.randrange(0, 900))
    loan = Terms(
        start_date=start,
        apr_basis_points=apr,
        term_months=36,
        monthly_payment_cents=monthly_payment(principal, apr, 36),
        first_due_date=start + dt.timedelta(days=30),
        fees_cents=rng.choice([0, rng.randrange(1, 100_000)]),
        shares=shares,
    )
    payments: list[Payment] = []
    day = start
    for _ in range(rng.randrange(0, 12)):
        day += dt.timedelta(days=rng.randrange(1, 60))
        car = rng.choice(list(shares))
        share = follow(loan, payments, day).shares[car]
        if rng.random() < 0.4 and not share.paid_off:
            # Paid off at the amount shown, as when the car sells.
            payments.append(Payment(day, round_cents(share.payoff), car))
        else:
            amount = rng.randrange(1, loan.monthly_payment_cents * 2 + 2)
            payments.append(Payment(day, amount, rng.choice([None, None, car])))
    return loan, payments, day + dt.timedelta(days=rng.randrange(0, 90))


# The cent goes wrong in about 1 loan in 500, so enough loans to catch it every time.
@pytest.mark.parametrize("seed", range(2_000))
def test_each_cars_loan_cost_is_its_cash_and_what_it_still_owes(seed: int) -> None:
    rng = random.Random(seed)
    loan, payments, on = shared_history(rng)

    status = follow(loan, payments, on)

    cost, cash, owed = status.loan_cost_by_car(), status.loan_cash_by_car(), status.payoff_by_car()
    for car, share in status.shares.items():
        # So the cash left after a sale minus the cash tied up is the profit, to the cent.
        assert cost[car] == cash[car] + owed[car]
        assert abs(cost[car] - share.loan_cost) < 1
    exact = sum((share.cash_cents + share.owed for share in status.shares.values()), Fraction(0))
    assert sum(cost.values()) == round_cents(exact)


@pytest.mark.parametrize("seed", range(50))
def test_the_order_of_different_days_does_not_matter(seed: int) -> None:
    rng = random.Random(seed)
    loan, payments = random_history(rng)
    by_day = {payment.date: payment for payment in payments}
    shuffled = list(by_day.values())
    rng.shuffle(shuffled)
    on = loan.start_date + dt.timedelta(days=31 * loan.term_months + 120)

    in_order = follow(loan, sorted(by_day.values(), key=lambda p: p.date), on)
    out_of_order = follow(loan, shuffled, on)

    assert in_order.shares == out_of_order.shares
