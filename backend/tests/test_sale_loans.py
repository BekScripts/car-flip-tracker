"""Loans in a car's results, and paying them off with its sale. 7.30% APR is 0.02% a day: 2 cents
a day for every 100 dollars. Today is fixed at TODAY, the day the cars are sold unless a test says
otherwise.
"""

import datetime as dt
import random
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import dates
from app.models import Car, LoanPayment, Stage, User
from tests.conftest import field_errors
from tests.factories import (
    LOAN_START,
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
)

D = dt.date
TODAY = D(2026, 6, 15)
BEFORE_THE_LOAN = "Before the loan with Westlake Floor Plan started, so it cannot be paid off then"


@pytest.fixture(autouse=True)
def today(monkeypatch: pytest.MonkeyPatch) -> list[dt.date]:
    """Change today[0] to move today."""
    day = [TODAY]
    monkeypatch.setattr(dates, "today", lambda: day[0])
    return day


def results(client: TestClient, car: Car) -> dict[str, Any]:
    response = client.get(f"/api/cars/{car.id}/results")
    assert response.status_code == 200, response.json()
    return response.json()


def payoffs(client: TestClient, car: Car, **params: str) -> dict[str, Any]:
    response = client.get(f"/api/cars/{car.id}/payoffs", params=params)
    assert response.status_code == 200, response.json()
    return response.json()


def sell(client: TestClient, car: Car, **fields: Any) -> dict[str, Any]:
    body = {"sale_price_cents": 1_250_000, "pay_off_loans": True} | fields
    response = client.post(f"/api/cars/{car.id}/sale", json=body)
    assert response.status_code == 200, response.json()
    return response.json()


def payments(db: Session) -> list[tuple[dt.date, int, int | None, bool]]:
    """Every loan payment as (date, amount, car, came with a sale), oldest first."""
    db.expire_all()
    return [
        (p.date, p.amount_cents, p.car_id, p.sale_stage_change_id is not None)
        for p in db.scalars(select(LoanPayment).order_by(LoanPayment.date, LoanPayment.id))
    ]


# Loans in the results


def test_loan_cost_and_cash_count_in_the_results(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    # 5,000.00 from Mar 3, with 150.00 of fees, and 1,000.00 paid back on Apr 3.
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=15_000)
    make_loan_payment(db, loan, date=D(2026, 4, 3), amount_cents=100_000)

    figures = results(client, car)

    # Apr 3: 31 days x 100 cents = 31.00 of interest, so 969.00 of principal, 4,031.00 left.
    # Jun 15: 73 days x 4,031.00 x 0.0002 = 58.8526.
    # Loan cost: 150.00 + 31.00 + 58.8526 = 239.8526, shown as 239.85.
    assert figures["cost_groups"][-1] == {"group": "loan", "total_cents": 23_985}
    assert figures["total_cost_cents"] == 850_000 + 23_985
    # Loan cash: 150.00 - 5,000.00 + 1,000.00, so 3,850.00 less of the owner's own cash.
    assert figures["money_tied_up_cents"] == 850_000 + 15_000 - 500_000 + 100_000


def test_the_summary_counts_loans_like_the_results(
    client: TestClient, owner: User, db: Session
) -> None:
    unsold = make_car(db, owner, Stage.REPAIR)
    sold = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {unsold: 500_000, sold: 300_000})
    sell(client, sold, sale_date="2026-06-01")

    summary = client.get("/api/summary").json()

    assert summary["money_tied_up_cents"] == results(client, unsold)["money_tied_up_cents"]
    assert summary["profit_cents"] == results(client, sold)["profit_cents"]
    assert results(client, sold)["cost_groups"][-1]["total_cents"] > 0


def test_a_sold_car_with_an_open_loan_keeps_gathering_interest(
    client: TestClient, owner: User, db: Session, today: list[dt.date]
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, pay_off_loans=False)
    on_sale_day = results(client, car)

    today[0] = TODAY + dt.timedelta(days=10)
    later = results(client, car)

    # 10 more days at 100 cents a day.
    assert later["profit_cents"] == on_sale_day["profit_cents"] - 1_000
    assert later["cash_left_cents"] == on_sale_day["cash_left_cents"] - 1_000
    assert later["days_held"] == on_sale_day["days_held"]

    # Paid off on that day, it stops.
    owed = payoffs(client, car)["total_cents"]
    response = client.post(
        f"/api/loans/{loan.id}/payments", json={"amount_cents": owed, "car_id": car.id}
    )
    assert response.status_code == 201
    today[0] = TODAY + dt.timedelta(days=40)
    assert results(client, car)["profit_cents"] == later["profit_cents"]
    assert results(client, car)["cash_left_cents"] == later["cash_left_cents"]


# Cash left minus the cash tied up is the profit


def sell_and_compare(client: TestClient, car: Car, price: int, fees: int | None = None) -> None:
    """Sell the car today, paying off its loans, and check the cash against the profit."""
    before = results(client, car)
    owed = payoffs(client, car)
    sell(client, car, sale_price_cents=price, selling_fees_cents=fees)
    after = results(client, car)

    assert after["cash_left_cents"] == price - (fees or 0) - owed["total_cents"]
    assert after["cash_left_cents"] - before["money_tied_up_cents"] == after["profit_cents"]
    # Paid off, so nothing more is owed and the profit stays.
    assert payoffs(client, car)["payoffs"] == []


def test_cash_left_without_a_loan(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_expense(db, car, amount_cents=45_000)

    sell_and_compare(client, car, 1_100_000, fees=15_000)


def test_cash_left_with_a_loan_without_payments(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 700_000}, apr_basis_points=999, fees_cents=12_345)

    sell_and_compare(client, car, 1_000_000)


def test_cash_left_with_a_loan_shared_with_another_car(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR)
    loan = make_loan(db, owner, {car: 600_000, other: 400_001}, apr_basis_points=1_899)
    make_loan_payment(db, loan, date=D(2026, 4, 3), amount_cents=75_013)
    make_loan_payment(db, loan, date=D(2026, 5, 3), amount_cents=20_000, car_id=other.id)

    sell_and_compare(client, car, 950_000, fees=9_999)

    # The other car's share stays open.
    assert payoffs(client, other)["total_cents"] > 0


def test_cash_left_with_two_loans(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    first = make_loan(db, owner, {car: 600_000}, lender="Westlake Floor Plan")
    make_loan(db, owner, {car: 150_000}, lender="Credit Union", apr_basis_points=0, fees_cents=0)
    make_loan_payment(db, first, date=D(2026, 5, 1), amount_cents=33_333)

    owed = payoffs(client, car)
    sell_and_compare(client, car, 1_300_000)

    assert [p["lender"] for p in owed["payoffs"]] == ["Westlake Floor Plan", "Credit Union"]
    assert owed["payoffs"][1]["amount_cents"] == 150_000


def test_cash_left_after_paying_too_much_before(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR)
    loan = make_loan(db, owner, {car: 300_000, other: 300_000})
    # Pays the car's share off, and 100.00 more, which counts as loan cost.
    make_loan_payment(db, loan, date=D(2026, 4, 3), amount_cents=310_000, car_id=car.id)

    assert payoffs(client, car)["payoffs"] == []
    sell_and_compare(client, car, 1_000_000)


def test_cash_left_to_the_cent_while_the_other_car_gathers_interest(
    client: TestClient, owner: User, db: Session, today: list[dt.date]
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR)
    # Paying off this share on May 26 leaves under half a cent, which rounding the shares
    # together would once have counted as a cent of cost.
    make_loan(db, owner, {car: 879_245, other: 448_856}, apr_basis_points=777)
    today[0] = D(2026, 5, 26)
    before = results(client, car)
    sell(client, car, sale_price_cents=1_200_000)

    today[0] = TODAY
    after = results(client, car)

    assert after["cash_left_cents"] == 1_200_000 - 894_967
    assert after["cash_left_cents"] - before["money_tied_up_cents"] == after["profit_cents"]


@pytest.mark.parametrize("seed", range(25))
def test_cash_left_for_random_loan_histories(
    client: TestClient, owner: User, db: Session, seed: int
) -> None:
    rng = random.Random(seed)
    car = make_car(db, owner, Stage.LISTED, purchase_price_cents=rng.randrange(100_000, 2_000_000))
    for _ in range(rng.randrange(4)):
        make_expense(
            db,
            car,
            category=rng.choice(["parts", "shipping", "labor"]),
            amount_cents=rng.randrange(1, 100_000),
            is_refund=rng.random() < 0.2,
        )
    for number in range(rng.randrange(1, 3)):
        other = make_car(db, owner, Stage.REPAIR) if rng.random() < 0.5 else None
        shares = {car: rng.randrange(50_000, 1_500_000)}
        if other:
            shares[other] = rng.randrange(50_000, 1_500_000)
        loan = make_loan(
            db,
            owner,
            shares,
            lender=f"Lender {number}",
            apr_basis_points=rng.choice([0, 730, 999, 1_899, rng.randrange(3_000)]),
            fees_cents=rng.randrange(0, 50_000),
        )
        # Before the sale day, so that every payment is either tied up or comes with the sale.
        for day in sorted(rng.sample(range(1, 100), rng.randrange(5))):
            make_loan_payment(
                db,
                loan,
                date=LOAN_START + dt.timedelta(days=day),
                amount_cents=rng.randrange(1_000, 400_000),
                car_id=rng.choice([None, None, car.id, other.id if other else None]),
            )

    sell_and_compare(client, car, rng.randrange(100_000, 3_000_000), rng.randrange(0, 30_000))


# Paying off with the sale


def test_the_payoff_is_recorded_with_the_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)

    # Mar 3 to Jun 1 is 90 days at 100 cents a day.
    assert payoffs(client, car, date="2026-06-01") == {
        "date": "2026-06-01",
        "payoffs": [
            {
                "loan_id": loan.id,
                "lender": "Westlake Floor Plan",
                "amount_cents": 509_000,
                "later_overpaid_cents": 0,
            }
        ],
        "total_cents": 509_000,
    }
    sold = sell(client, car, sale_date="2026-06-01")

    assert sold["stage"] == "sold"
    assert payments(db) == [(D(2026, 6, 1), 509_000, car.id, True)]
    assert results(client, car)["cash_left_cents"] == 1_250_000 - 509_000


def test_without_pay_off_loans_nothing_is_paid(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000}, fees_cents=0)

    sell(client, car, pay_off_loans=False)

    assert payments(db) == []
    # Still owed: 104 days at 100 cents a day.
    assert results(client, car)["cash_left_cents"] == 1_250_000 - 510_400


@pytest.mark.parametrize(
    ("sale_date", "message"),
    [
        ("2026-03-02", BEFORE_THE_LOAN),
        ("2026-06-16", "Must not be in the future to pay off the loans with the sale"),
    ],
)
def test_a_payoff_that_cannot_be_dated_then_stops_the_sale(
    client: TestClient, owner: User, db: Session, sale_date: str, message: str
) -> None:
    car = make_car(db, owner, Stage.LISTED, purchase_date=D(2026, 3, 1))
    make_loan(db, owner, {car: 500_000})

    response = client.post(
        f"/api/cars/{car.id}/sale",
        json={"sale_price_cents": 1_250_000, "sale_date": sale_date, "pay_off_loans": True},
    )

    assert field_errors(response) == {"sale_date": message}
    assert client.get(f"/api/cars/{car.id}").json()["stage"] == "listed"
    assert payments(db) == []


# A sale dated before payments already recorded


def test_a_payoff_before_a_later_payment_says_what_it_would_overpay(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, apr_basis_points=0, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 6, 10), amount_cents=50_000)

    # Paid off on Jun 1, the 500.00 of Jun 10 is above the payoff and counts as loan cost.
    [early] = payoffs(client, car, date="2026-06-01")["payoffs"]
    assert (early["amount_cents"], early["later_overpaid_cents"]) == (500_000, 50_000)
    # On or after the payment, it is part of the payoff and nothing is overpaid.
    for day in ("2026-06-10", "2026-06-15"):
        [later] = payoffs(client, car, date=day)["payoffs"]
        assert (later["amount_cents"], later["later_overpaid_cents"]) == (450_000, 0)

    # Still allowed, and it costs exactly what was said.
    sell(client, car, sale_date="2026-06-01", sale_price_cents=1_000_000)
    assert results(client, car)["cost_groups"][-1] == {"group": "loan", "total_cents": 50_000}


def test_with_interest_the_whole_later_payment_is_overpaid(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 6, 10), amount_cents=12_345, car_id=car.id)

    [payoff] = payoffs(client, car, date="2026-06-01")["payoffs"]

    assert (payoff["amount_cents"], payoff["later_overpaid_cents"]) == (509_000, 12_345)


def test_a_later_payment_for_the_other_car_overpays_nothing(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR)
    loan = make_loan(db, owner, {car: 500_000, other: 500_000}, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 6, 10), amount_cents=50_000, car_id=other.id)
    # A normal payment goes to the shares still open, so only to the other car's once this one
    # is paid off.
    make_loan_payment(db, loan, date=D(2026, 6, 12), amount_cents=30_000)

    [payoff] = payoffs(client, car, date="2026-06-01")["payoffs"]

    assert (payoff["amount_cents"], payoff["later_overpaid_cents"]) == (509_000, 0)


def test_a_payment_on_the_payoff_day_is_not_later(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, apr_basis_points=0, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 6, 1), amount_cents=50_000)

    [payoff] = payoffs(client, car, date="2026-06-01")["payoffs"]

    assert (payoff["amount_cents"], payoff["later_overpaid_cents"]) == (450_000, 0)


def test_a_new_sale_date_before_a_later_payment_says_what_it_would_overpay(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, apr_basis_points=0, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 6, 10), amount_cents=50_000)
    sell(client, car, sale_date="2026-06-15")

    changed = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-06-01"}).json()

    assert changed["moved_payoffs"] == [
        {
            "loan_id": loan.id,
            "lender": "Westlake Floor Plan",
            "old_date": "2026-06-15",
            "old_amount_cents": 450_000,
            "new_date": "2026-06-01",
            "new_amount_cents": 500_000,
            "later_overpaid_cents": 50_000,
        }
    ]
    assert results(client, car)["cost_groups"][-1] == {"group": "loan", "total_cents": 50_000}

    # Moved back after the payment, nothing is overpaid.
    changed = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-06-12"}).json()
    [moved] = changed["moved_payoffs"]
    assert (moved["new_amount_cents"], moved["later_overpaid_cents"]) == (450_000, 0)
    assert results(client, car)["cost_groups"][-1] == {"group": "loan", "total_cents": 0}


# Undoing the sale


def test_undoing_the_sale_deletes_its_payoff_and_says_so(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    # Another payment for the same car on the same day, which is not part of the sale.
    make_loan_payment(db, loan, date=D(2026, 6, 1), amount_cents=1_000, car_id=car.id)

    response = client.delete(f"/api/cars/{car.id}/sale")

    assert response.status_code == 200
    assert response.json()["stage"] == "listed"
    assert response.json()["deleted_payoffs"] == [
        {"loan_id": loan.id, "lender": "Westlake Floor Plan", "amount_cents": 509_000}
    ]
    assert payments(db) == [(D(2026, 6, 1), 1_000, car.id, False)]


def test_undoing_a_sale_without_payoffs_deletes_none(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000})
    sell(client, car, pay_off_loans=False)

    assert client.delete(f"/api/cars/{car.id}/sale").json()["deleted_payoffs"] == []


def test_selling_again_links_the_new_payoff_to_the_new_sale(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    client.delete(f"/api/cars/{car.id}/sale")

    sell(client, car, sale_date="2026-06-11")

    assert payments(db) == [(D(2026, 6, 11), 510_000, car.id, True)]
    assert len(client.delete(f"/api/cars/{car.id}/sale").json()["deleted_payoffs"]) == 1
    assert payments(db) == []


# A new sale date


def test_a_new_sale_date_moves_the_payoff_at_that_dates_amount(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    make_loan_payment(db, loan, date=D(2026, 4, 3), amount_cents=103_100)
    sell(client, car, sale_date="2026-06-01")
    # Apr 3: 31.00 of interest and 1,000.00 of principal, 4,000.00 left. Jun 1 is 59 days later.
    assert payments(db)[-1] == (D(2026, 6, 1), 400_000 + 4_720, car.id, True)

    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-05-01"})

    assert response.status_code == 200
    # May 1 is 28 days after Apr 3.
    assert payments(db)[-1] == (D(2026, 5, 1), 400_000 + 2_240, car.id, True)
    assert response.json()["moved_payoffs"] == [
        {
            "loan_id": loan.id,
            "lender": "Westlake Floor Plan",
            "old_date": "2026-06-01",
            "old_amount_cents": 404_720,
            "new_date": "2026-05-01",
            "new_amount_cents": 402_240,
            "later_overpaid_cents": 0,
        }
    ]
    assert (response.json()["deleted_payoffs"], response.json()["kept_payoffs"]) == ([], [])
    after = results(client, car)
    assert after["cash_left_cents"] == 1_250_000 - 402_240
    assert payoffs(client, car)["payoffs"] == []


def test_other_sale_changes_leave_the_payoff(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")

    response = client.patch(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_300_000, "buyer_name": "Sam"}
    )

    assert payments(db) == [(D(2026, 6, 1), 509_000, car.id, True)]
    changed = response.json()
    assert (changed["moved_payoffs"], changed["deleted_payoffs"], changed["kept_payoffs"]) == (
        [],
        [],
        [],
    )


def test_a_payoff_no_longer_needed_on_the_new_date_is_deleted(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-10")
    # The owner had paid it off on Jun 1 already, and records that now.
    make_loan_payment(db, loan, date=D(2026, 6, 1), amount_cents=509_000, car_id=car.id)

    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-06-05"})

    assert payments(db) == [(D(2026, 6, 1), 509_000, car.id, False)]
    # Mar 3 to Jun 10 is 99 days at 100 cents a day.
    assert response.json()["deleted_payoffs"] == [
        {
            "loan_id": loan.id,
            "lender": "Westlake Floor Plan",
            "date": "2026-06-10",
            "amount_cents": 509_900,
        }
    ]
    assert response.json()["moved_payoffs"] == []


def test_a_payoff_the_owner_changed_keeps_its_date_and_amount(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    westlake = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    union = make_loan(
        db, owner, {car: 150_000}, lender="Credit Union", apr_basis_points=0, fees_cents=0
    )
    sell(client, car, sale_date="2026-06-01")
    by_loan = {
        p["loan_id"]: p
        for loan in (westlake, union)
        for p in client.get(f"/api/loans/{loan.id}").json()["payments"]
    }
    # The lender's statement says 5,123.45 on Jun 4.
    response = client.patch(
        f"/api/loan-payments/{by_loan[westlake.id]['id']}",
        json={"date": "2026-06-04", "amount_cents": 512_345},
    )
    assert response.status_code == 200

    changed = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-06-02"}).json()

    assert changed["kept_payoffs"] == [
        {
            "loan_id": westlake.id,
            "lender": "Westlake Floor Plan",
            "date": "2026-06-04",
            "amount_cents": 512_345,
        }
    ]
    # The other loan's payoff, not changed by the owner, moves.
    assert changed["moved_payoffs"] == [
        {
            "loan_id": union.id,
            "lender": "Credit Union",
            "old_date": "2026-06-01",
            "old_amount_cents": 150_000,
            "new_date": "2026-06-02",
            "new_amount_cents": 150_000,
            "later_overpaid_cents": 0,
        }
    ]
    assert payments(db) == [
        (D(2026, 6, 2), 150_000, car.id, True),
        (D(2026, 6, 4), 512_345, car.id, True),
    ]

    # Undoing the sale still deletes it, and says so.
    undone = client.delete(f"/api/cars/{car.id}/sale").json()
    assert {p["amount_cents"] for p in undone["deleted_payoffs"]} == {512_345, 150_000}
    assert payments(db) == []


def test_changing_only_the_notes_of_a_payoff_lets_it_move(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    [payment] = client.get(f"/api/loans/{loan.id}").json()["payments"]
    client.patch(f"/api/loan-payments/{payment['id']}", json={"notes": "Wired to Westlake"})
    # The same date and amount as before is no change either.
    client.patch(
        f"/api/loan-payments/{payment['id']}", json={"date": "2026-06-01", "amount_cents": 509_000}
    )

    changed = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-06-02"}).json()

    assert [p["new_amount_cents"] for p in changed["moved_payoffs"]] == [509_100]
    assert changed["kept_payoffs"] == []
    [moved] = client.get(f"/api/loans/{loan.id}").json()["payments"]
    assert (moved["date"], moved["notes"], moved["with_sale"]) == (
        "2026-06-02",
        "Wired to Westlake",
        True,
    )


def test_a_moved_payoff_comes_after_the_payments_already_on_its_day(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    other = make_car(db, owner, Stage.REPAIR)
    loan = make_loan(db, owner, {car: 500_000, other: 500_000})
    sell(client, car, sale_date="2026-06-01")
    # Recorded after the sale, for the day the sale is then moved to.
    make_loan_payment(db, loan, date=D(2026, 5, 1), amount_cents=100_000)

    changed = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-05-01"}).json()

    # The payoff was worked out after the normal payment, so it pays the share off.
    assert payoffs(client, car)["payoffs"] == []
    [moved] = changed["moved_payoffs"]
    assert moved["new_amount_cents"] < 505_900
    order = [
        (p["date"], p["car_id"]) for p in client.get(f"/api/loans/{loan.id}").json()["payments"]
    ]
    # Newest first: on May 1, the payoff comes after the normal payment.
    assert order == [("2026-05-01", car.id), ("2026-05-01", None)]


def test_a_new_sale_date_the_payoff_cannot_have_is_refused(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED, purchase_date=D(2026, 3, 1))
    make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")

    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": "2026-03-02"})

    assert field_errors(response) == {"sale_date": BEFORE_THE_LOAN}
    assert client.get(f"/api/cars/{car.id}").json()["sale_date"] == "2026-06-01"
    assert payments(db) == [(D(2026, 6, 1), 509_000, car.id, True)]


FUTURE = "2026-07-01"
IN_THE_FUTURE = "Must not be in the future to pay off the loans with the sale"


def move_sale_to_the_future(client: TestClient, car: Car) -> dict[str, Any]:
    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": FUTURE})
    assert response.status_code == 200, response.json()
    assert response.json()["sale_date"] == FUTURE
    assert [change["date"] for change in response.json()["stage_changes"]][-1] == FUTURE
    return response.json()


def test_a_future_sale_date_is_allowed_without_loans(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    sell(client, car, sale_date="2026-06-01")

    changed = move_sale_to_the_future(client, car)

    assert (changed["moved_payoffs"], changed["deleted_payoffs"], changed["kept_payoffs"]) == (
        [],
        [],
        [],
    )
    assert payments(db) == []


def test_a_future_sale_date_is_allowed_without_a_payoff_with_the_sale(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01", pay_off_loans=False)

    changed = move_sale_to_the_future(client, car)

    assert changed["moved_payoffs"] == []
    assert payments(db) == []


def test_a_future_sale_date_is_refused_when_a_payoff_would_move(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    before = client.get(f"/api/cars/{car.id}").json()

    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": FUTURE})

    assert field_errors(response) == {"sale_date": IN_THE_FUTURE}
    assert client.get(f"/api/cars/{car.id}").json() == before
    assert payments(db) == [(D(2026, 6, 1), 509_000, car.id, True)]


def change_payoff(client: TestClient, loan_id: int) -> None:
    """As the owner, to the lender's statement of 5,123.45 on Jun 4."""
    [payment] = client.get(f"/api/loans/{loan_id}").json()["payments"]
    response = client.patch(
        f"/api/loan-payments/{payment['id']}", json={"date": "2026-06-04", "amount_cents": 512_345}
    )
    assert response.status_code == 200, response.json()


def test_a_future_sale_date_is_allowed_when_the_owner_changed_the_only_payoff(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    change_payoff(client, loan.id)

    changed = move_sale_to_the_future(client, car)

    assert changed["kept_payoffs"] == [
        {
            "loan_id": loan.id,
            "lender": "Westlake Floor Plan",
            "date": "2026-06-04",
            "amount_cents": 512_345,
        }
    ]
    assert changed["moved_payoffs"] == []
    assert payments(db) == [(D(2026, 6, 4), 512_345, car.id, True)]


def test_a_future_sale_date_is_refused_when_one_of_two_payoffs_would_move(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    westlake = make_loan(db, owner, {car: 500_000}, fees_cents=0)
    make_loan(db, owner, {car: 150_000}, lender="Credit Union", apr_basis_points=0, fees_cents=0)
    sell(client, car, sale_date="2026-06-01")
    change_payoff(client, westlake.id)
    before = client.get(f"/api/cars/{car.id}").json()

    response = client.patch(f"/api/cars/{car.id}/sale", json={"sale_date": FUTURE})

    assert field_errors(response) == {"sale_date": IN_THE_FUTURE}
    assert client.get(f"/api/cars/{car.id}").json() == before
    assert payments(db) == [
        (D(2026, 6, 1), 150_000, car.id, True),
        (D(2026, 6, 4), 512_345, car.id, True),
    ]


# The payoff in the loans API


def test_the_loans_api_shows_and_keeps_a_sale_payoff_with_its_car(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    loan = make_loan(db, owner, {car: 500_000})
    sell(client, car)
    [payment] = client.get(f"/api/loans/{loan.id}").json()["payments"]

    response = client.patch(f"/api/loan-payments/{payment['id']}", json={"car_id": None})

    assert payment["with_sale"] is True
    assert field_errors(response) == {
        "car_id": "Paid off this car's share when it sold, so it stays with this car"
    }
    assert db.scalar(select(func.count()).select_from(LoanPayment)) == 1
