"""The loans API. Most examples use 7.30% APR, which is 0.02% a day: 2 cents a day for every 100
dollars. Today is fixed at TODAY, so the interest up to today is known.
"""

import datetime as dt
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import dates
from app.api.fields import MAX_INTEGER
from app.api.loans import OVERPAID
from app.loans import monthly_payment
from app.models import Car, Loan, LoanPayment, LoanShare, Stage, User
from tests.conftest import field_errors
from tests.factories import make_car, make_loan, make_loan_payment, make_user

D = dt.date
TODAY = D(2026, 6, 3)
# Mar 3 to Jun 3 is 92 days.
LOAN = {
    "lender": "Westlake Floor Plan",
    "start_date": "2026-03-03",
    "apr_basis_points": 730,
    "term_months": 12,
    "first_due_date": "2026-04-03",
    "fees_cents": 15_000,
}


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def loan_body(shares: dict[Car, int], **fields: Any) -> dict[str, Any]:
    return (
        LOAN
        | {
            "principal_cents": sum(shares.values()),
            "shares": [{"car_id": car.id, "principal_cents": c} for car, c in shares.items()],
        }
        | fields
    )


def create(client: TestClient, shares: dict[Car, int], **fields: Any) -> dict[str, Any]:
    response = client.post("/api/loans", json=loan_body(shares, **fields))
    assert response.status_code == 201, response.json()
    return response.json()


def pay(client: TestClient, loan_id: int, **fields: Any) -> dict[str, Any]:
    response = client.post(f"/api/loans/{loan_id}/payments", json=fields)
    assert response.status_code == 201, response.json()
    return response.json()


def get(client: TestClient, loan_id: int) -> dict[str, Any]:
    response = client.get(f"/api/loans/{loan_id}")
    assert response.status_code == 200, response.json()
    return response.json()


def by_car(loan: dict[str, Any]) -> dict[int, dict[str, Any]]:
    return {share["car"]["id"]: share for share in loan["shares"]}


def split(payment: dict[str, Any]) -> tuple[int, int, int]:
    return payment["interest_cents"], payment["principal_cents"], payment["overpaid_cents"]


# A loan for two cars


def test_create_a_loan_for_two_cars(client: TestClient, owner: User, db: Session) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.LISTED, make="Honda", model="Civic")

    loan = create(client, {camry: 900_000, civic: 600_000}, lender=" Westlake Floor Plan ")

    payment = monthly_payment(1_500_000, 730, 12)
    assert loan == loan | {
        "lender": "Westlake Floor Plan",
        "principal_cents": 1_500_000,
        "apr_basis_points": 730,
        "monthly_payment_cents": payment,
        "paid_cents": 0,
        "balance_cents": 1_500_000,
        # 92 days at 300 cents a day.
        "payoff_cents": 1_527_600,
        # Apr 3 and May 3 are past and unpaid. Jun 3 is due today.
        "overdue_cents": 2 * payment,
        "next_due": {"date": "2026-06-03", "amount_cents": payment},
        "progress_basis_points": 0,
        "payments": [],
    }
    assert [car["model"] for car in loan["cars"]] == ["Camry", "Civic"]
    shares = by_car(loan)
    # The fees are split like the principal, 60% and 40%.
    assert shares[camry.id] == shares[camry.id] | {
        "principal_cents": 900_000,
        "fees_cents": 9_000,
        "balance_cents": 900_000,
        "payoff_cents": 916_560,
        "interest_cents": 16_560,
        "paid_cents": 0,
    }
    assert shares[civic.id]["fees_cents"] == 6_000
    assert shares[civic.id]["payoff_cents"] == 611_040
    assert get(client, loan["id"]) == loan


def test_payments_of_a_two_car_loan(client: TestClient, owner: User, db: Session) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.SOLD, make="Honda", model="Civic")
    loan = create(client, {camry: 900_000, civic: 600_000})

    # After 31 days the payoffs are 905,580 and 603,720 cents: still 60% and 40%.
    first = pay(client, loan["id"], date="2026-04-03", amount_cents=100_000)
    assert split(first) == (9_300, 90_700, 0)
    assert {part["car_id"]: split(part) for part in first["parts"]} == {
        camry.id: (5_580, 54_420, 0),
        civic.id: (3_720, 36_280, 0),
    }
    assert first["warning"] is None

    # The Civic sold, so its share is paid off on its own: 563,720 left and 30 days of interest,
    # 3,382.32. Paying the payoff shown leaves less than half a cent, which is not owed.
    payoff = pay(client, loan["id"], date="2026-05-03", amount_cents=567_102, car_id=civic.id)
    assert (payoff["car_id"], split(payoff), payoff["warning"]) == (
        civic.id,
        (3_382, 563_720, 0),
        None,
    )

    # A normal payment now goes to the Camry alone.
    normal = pay(client, loan["id"], date="2026-05-10", amount_cents=10_000)
    assert [part["car_id"] for part in normal["parts"]] == [camry.id]

    # Paying the Civic again is above its payoff amount. It is saved, with a warning.
    extra = pay(client, loan["id"], date="2026-05-20", amount_cents=5_000, car_id=civic.id)
    assert (split(extra), extra["warning"]) == ((0, 0, 5_000), OVERPAID)

    shares = by_car(get(client, loan["id"]))
    assert (shares[civic.id]["payoff_cents"], shares[civic.id]["balance_cents"]) == (0, 0)
    assert shares[civic.id]["paid_cents"] == 40_000 + 567_102 + 5_000
    assert shares[camry.id]["paid_cents"] == 60_000 + 10_000


def test_payments_are_listed_newest_first(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    pay(client, loan["id"], date="2026-05-03", amount_cents=50_000)
    pay(client, loan["id"], date="2026-04-03", amount_cents=50_000, notes=" Late fee waived ")

    payments = get(client, loan["id"])["payments"]

    assert [(p["date"], p["notes"]) for p in payments] == [
        ("2026-05-03", None),
        ("2026-04-03", "Late fee waived"),
    ]


def test_figures_of_a_loan_with_payments(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000}, monthly_payment_cents=105_000)
    # 6,200 and 5,400 of interest, and 100,000 of principal each time.
    pay(client, loan["id"], date="2026-04-03", amount_cents=106_200)
    pay(client, loan["id"], date="2026-05-03", amount_cents=105_400)

    assert get(client, loan["id"]) | {"shares": None, "payments": None} == loan | {
        "paid_cents": 211_600,
        "paid_principal_cents": 200_000,
        "paid_interest_cents": 11_600,
        "paid_overpaid_cents": 0,
        "balance_cents": 800_000,
        # 31 days at 160 cents a day.
        "payoff_cents": 804_960,
        "overdue_cents": 0,
        # 3 x 105,000 due by Jun 3, and 211,600 paid.
        "next_due": {"date": "2026-06-03", "amount_cents": 103_400},
        "progress_basis_points": 2_000,
        "shares": None,
        "payments": None,
        "updated_at": loan["updated_at"],
    }


# Changing the history


def test_editing_an_old_payment_splits_the_later_ones_again(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    first = pay(client, loan["id"], date="2026-04-03", amount_cents=100_000)
    second = pay(client, loan["id"], date="2026-05-03", amount_cents=100_000)
    # 906,200 left, and 30 days at 181.24 cents a day.
    assert split(second) == (5_437, 94_563, 0)

    response = client.patch(f"/api/loan-payments/{first['id']}", json={"amount_cents": 50_000})

    assert response.status_code == 200
    assert split(response.json()) == (6_200, 43_800, 0)
    # Now 956,200 was left, so more of the second payment went to interest.
    payments = {p["id"]: p for p in get(client, loan["id"])["payments"]}
    assert split(payments[second["id"]]) == (5_737, 94_263, 0)


def test_deleting_a_payment(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    payment = pay(client, loan["id"], date="2026-04-03", amount_cents=100_000)

    assert client.delete(f"/api/loan-payments/{payment['id']}").status_code == 204

    assert get(client, loan["id"])["payments"] == []


def test_a_payment_can_change_to_the_whole_loan(
    client: TestClient, owner: User, db: Session
) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {camry: 900_000, civic: 600_000})
    payment = pay(client, loan["id"], date="2026-04-03", amount_cents=100_000, car_id=civic.id)

    response = client.patch(f"/api/loan-payments/{payment['id']}", json={"car_id": None})

    assert response.json()["car_id"] is None
    assert {part["car_id"] for part in response.json()["parts"]} == {camry.id, civic.id}


def test_update_the_terms_and_shares(client: TestClient, owner: User, db: Session) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {camry: 1_000_000})
    pay(client, loan["id"], date="2026-04-03", amount_cents=100_000)

    response = client.patch(
        f"/api/loans/{loan['id']}",
        json={
            "principal_cents": 1_500_000,
            "shares": [
                {"car_id": camry.id, "principal_cents": 900_000},
                {"car_id": civic.id, "principal_cents": 600_000},
            ],
            "notes": "Second car added",
        },
    )

    assert response.status_code == 200, response.json()
    updated = response.json()
    assert (updated["principal_cents"], updated["notes"]) == (1_500_000, "Second car added")
    assert {car_id: s["principal_cents"] for car_id, s in by_car(updated).items()} == {
        camry.id: 900_000,
        civic.id: 600_000,
    }
    # The payment stays, and is split between both cars now.
    assert {part["car_id"] for part in updated["payments"][0]["parts"]} == {camry.id, civic.id}
    # The terms not sent stay.
    assert (updated["apr_basis_points"], updated["lender"]) == (730, "Westlake Floor Plan")
    assert db.scalar(select(func.count()).select_from(LoanShare)) == 2


def test_update_works_out_the_apr_again(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})

    response = client.patch(
        f"/api/loans/{loan['id']}",
        json={"term_months": 60, "monthly_payment_cents": 19_919, "apr_basis_points": None},
    )

    assert response.json()["apr_basis_points"] == 725


def test_delete_a_loan_with_its_payments(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    pay(client, loan["id"], date="2026-04-03", amount_cents=100_000)

    assert client.delete(f"/api/loans/{loan['id']}").status_code == 204

    assert client.get(f"/api/loans/{loan['id']}").status_code == 404
    assert db.scalar(select(func.count()).select_from(LoanPayment)) == 0
    assert db.get(Car, car.id) is not None


# The APR or the monthly payment


def test_the_monthly_payment_is_worked_out_from_the_apr(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    loan = create(client, {car: 1_000_000}, apr_basis_points=725, term_months=60)

    assert loan["monthly_payment_cents"] == 19_919


def test_the_apr_is_worked_out_from_the_monthly_payment(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    loan = create(
        client,
        {car: 1_000_000},
        apr_basis_points=None,
        monthly_payment_cents=19_919,
        term_months=60,
    )

    assert loan["apr_basis_points"] == 725


def test_both_given_are_kept(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    loan = create(client, {car: 1_000_000}, monthly_payment_cents=50_000)

    assert (loan["apr_basis_points"], loan["monthly_payment_cents"]) == (730, 50_000)


# Validation


@pytest.mark.parametrize(
    ("fields", "errors"),
    [
        (
            {"apr_basis_points": None},
            {
                "apr_basis_points": "Enter the APR or the monthly payment",
                "monthly_payment_cents": "Enter the APR or the monthly payment",
            },
        ),
        (
            {"apr_basis_points": None, "monthly_payment_cents": 1_000},
            {"monthly_payment_cents": "The payments do not even add up to the principal"},
        ),
        ({"first_due_date": "2026-03-03"}, {"first_due_date": "Must be after the start date"}),
        (
            {"principal_cents": 1_000_001},
            {"shares": "The shares of the cars must add up to the principal"},
        ),
        ({"lender": "  "}, {"lender": "Required"}),
        ({"term_months": 0}, {"term_months": "Input should be greater than 0"}),
        (
            {"apr_basis_points": -1},
            {"apr_basis_points": "Input should be greater than or equal to 0"},
        ),
        ({"shares": []}, {"shares": "List should have at least 1 item after validation, not 0"}),
        # No field for an account number, and nowhere to put one.
        ({"account_number": "123456789"}, {"account_number": "Extra inputs are not permitted"}),
    ],
)
def test_refuses_loans_that_do_not_add_up(
    client: TestClient,
    owner: User,
    db: Session,
    fields: dict[str, Any],
    errors: dict[str, str],
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    response = client.post("/api/loans", json=loan_body({car: 1_000_000}) | fields)

    assert field_errors(response) == errors


@pytest.mark.parametrize(
    ("period", "errors"),
    [
        # "26" typed for the year.
        (("0026-03-03", "0026-04-03"), {"start_date": "Must be in 2000 or later"}),
        (("1999-12-31", "2000-01-31"), {"start_date": "Must be in 2000 or later"}),
        # A year from TODAY is Jun 3, 2027.
        (("2027-06-04", "2027-07-04"), {"start_date": "Must not be more than a year from today"}),
        # Due dates past the year 9999 would break every figure.
        (
            ("2026-03-03", "9999-06-01"),
            {"first_due_date": "Must be within a year of the start date"},
        ),
        (
            ("2026-03-03", "2027-03-04"),
            {"first_due_date": "Must be within a year of the start date"},
        ),
    ],
)
def test_refuses_dates_far_from_today(
    client: TestClient,
    owner: User,
    db: Session,
    period: tuple[str, str],
    errors: dict[str, str],
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    start, first_due = period

    response = client.post(
        "/api/loans",
        json=loan_body({car: 1_000_000}, start_date=start, first_due_date=first_due),
    )

    assert field_errors(response) == errors
    assert db.scalar(select(func.count()).select_from(Loan)) == 0
    assert client.get("/api/loans").json()["loans"] == []


def test_accepts_dates_up_to_a_year_ahead(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    later = create(client, {car: 500_000}, start_date="2027-06-03", first_due_date="2028-06-03")
    earliest = create(client, {car: 500_000}, start_date="2000-01-01", first_due_date="2000-02-01")

    assert (later["start_date"], earliest["start_date"]) == ("2027-06-03", "2000-01-01")


def test_dates_are_checked_on_update_too(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})

    response = client.patch(f"/api/loans/{loan['id']}", json={"first_due_date": "9999-06-01"})

    assert field_errors(response) == {"first_due_date": "Must be within a year of the start date"}
    db.expire_all()
    assert db.get(Loan, loan["id"]).first_due_date == D(2026, 4, 3)
    assert client.get("/api/loans").status_code == 200

    response = client.patch(f"/api/loans/{loan['id']}", json={"start_date": "0026-03-03"})

    assert field_errors(response) == {"start_date": "Must be in 2000 or later"}
    db.expire_all()
    assert db.get(Loan, loan["id"]).start_date == D(2026, 3, 3)


def test_refuses_a_worked_out_payment_too_large_to_store(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    response = client.post(
        "/api/loans", json=loan_body({car: MAX_INTEGER}, apr_basis_points=730, term_months=1)
    )

    assert field_errors(response) == {
        "monthly_payment_cents": "Comes out above the largest amount that can be stored."
        " Check the principal, APR and term"
    }
    assert db.scalar(select(func.count()).select_from(Loan)) == 0


def test_a_car_is_in_a_loan_only_once(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    body = loan_body({car: 500_000}, principal_cents=1_000_000)
    body["shares"] *= 2

    response = client.post("/api/loans", json=body)

    assert field_errors(response) == {"shares": "A car can be in the loan only once"}


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_only_bought_cars_take_a_loan(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    response = client.post("/api/loans", json=loan_body({car: 1_000_000}))

    assert field_errors(response) == {
        "shares.0.car_id": f"A car in {stage} was not bought, so it cannot be in a loan"
    }


@pytest.mark.parametrize(
    ("fields", "errors"),
    [
        ({"date": "2026-03-02"}, {"date": "Must not be before the loan started"}),
        ({"date": "2026-06-04"}, {"date": "Must not be in the future"}),
        ({"amount_cents": 0}, {"amount_cents": "Input should be greater than 0"}),
        ({"car_id": 999_999}, {"car_id": "Not a car in this loan"}),
    ],
)
def test_refuses_payments_that_do_not_fit(
    client: TestClient,
    owner: User,
    db: Session,
    fields: dict[str, Any],
    errors: dict[str, str],
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})

    response = client.post(
        f"/api/loans/{loan['id']}/payments", json={"amount_cents": 50_000} | fields
    )

    assert field_errors(response) == errors


def test_a_payment_dated_on_the_start_date_or_today(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})

    pay(client, loan["id"], date="2026-03-03", amount_cents=50_000)
    left_out = pay(client, loan["id"], amount_cents=50_000)

    assert left_out["date"] == TODAY.isoformat()


def test_editing_a_payment_is_checked_too(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    payment = pay(client, loan["id"], date="2026-04-03", amount_cents=50_000)

    response = client.patch(f"/api/loan-payments/{payment['id']}", json={"date": "2026-01-01"})

    assert field_errors(response) == {"date": "Must not be before the loan started"}
    assert get(client, loan["id"])["payments"][0]["date"] == "2026-04-03"


def test_the_start_cannot_move_after_a_payment(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    pay(client, loan["id"], date="2026-04-03", amount_cents=50_000)

    response = client.patch(
        f"/api/loans/{loan['id']}",
        json={"start_date": "2026-04-04", "first_due_date": "2026-05-04"},
    )

    assert field_errors(response) == {
        "start_date": "A payment is dated before this. Change or delete it first"
    }


def test_a_car_with_its_own_payments_stays_in_the_loan(
    client: TestClient, owner: User, db: Session
) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.SOLD)
    loan = create(client, {camry: 900_000, civic: 600_000})
    pay(client, loan["id"], date="2026-04-03", amount_cents=50_000, car_id=civic.id)

    response = client.patch(
        f"/api/loans/{loan['id']}",
        json={
            "principal_cents": 900_000,
            "shares": [{"car_id": camry.id, "principal_cents": 900_000}],
        },
    )

    assert field_errors(response) == {
        "shares": "A payment was made for a car left out here. Change or delete it first"
    }


def test_required_terms_cannot_be_cleared(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})

    response = client.patch(f"/api/loans/{loan['id']}", json={"lender": None, "shares": None})

    assert field_errors(response) == {"lender": "Required", "shares": "Required"}


# All loans


def test_list_loans_with_totals(client: TestClient, owner: User, db: Session) -> None:
    camry = make_car(db, owner, Stage.REPAIR)
    civic = make_car(db, owner, Stage.SOLD)
    # 6,200 and 5,400 of interest. 800,000 left on Jun 3, with 31 days of interest: 4,960.
    newer = make_loan(db, owner, {camry: 1_000_000}, monthly_payment_cents=105_000)
    make_loan_payment(db, newer, date=D(2026, 4, 3), amount_cents=106_200)
    make_loan_payment(db, newer, date=D(2026, 5, 3), amount_cents=105_400)
    # 3,000 of interest last year and 2,480 this year. 300,000 left, and 123 days of interest:
    # 7,380. Its last due date has passed, so all of it is overdue.
    older = make_loan(
        db,
        owner,
        {civic: 500_000},
        start_date=D(2025, 12, 1),
        first_due_date=D(2026, 1, 1),
        term_months=3,
        monthly_payment_cents=100_000,
    )
    make_loan_payment(db, older, date=D(2025, 12, 31), amount_cents=103_000)
    make_loan_payment(db, older, date=D(2026, 1, 31), amount_cents=102_480)

    response = client.get("/api/loans")

    assert response.status_code == 200
    result = response.json()
    assert [loan["id"] for loan in result["loans"]] == [newer.id, older.id]
    assert [(loan["payoff_cents"], loan["overdue_cents"]) for loan in result["loans"]] == [
        (804_960, 0),
        (307_380, 307_380),
    ]
    assert result["loans"][0]["next_due"] == {"date": "2026-06-03", "amount_cents": 103_400}
    assert result["loans"][1]["next_due"] is None
    assert {key: value for key, value in result.items() if key != "loans"} == {
        "owed_cents": 804_960 + 307_380,
        "due_this_month_cents": 103_400 + 307_380,
        "interest_paid_this_year_cents": 6_200 + 5_400 + 2_480,
    }


def test_no_loans(client: TestClient, owner: User) -> None:
    assert client.get("/api/loans").json() == {
        "loans": [],
        "owed_cents": 0,
        "due_this_month_cents": 0,
        "interest_paid_this_year_cents": 0,
    }


# Other users


def test_another_users_loans_are_out_of_reach(client: TestClient, owner: User, db: Session) -> None:
    stranger = make_user(db)
    their_car = make_car(db, stranger, Stage.REPAIR)
    their_loan = make_loan(db, stranger, {their_car: 1_000_000})
    their_payment = make_loan_payment(db, their_loan)
    loan_url, payment_url = f"/api/loans/{their_loan.id}", f"/api/loan-payments/{their_payment.id}"

    assert client.get("/api/loans").json()["loans"] == []
    for response in [
        client.get(loan_url),
        client.patch(loan_url, json={"lender": "Mine now"}),
        client.delete(loan_url),
        client.post(f"{loan_url}/payments", json={"amount_cents": 50_000}),
        client.patch(payment_url, json={"amount_cents": 1}),
        client.delete(payment_url),
    ]:
        assert response.status_code == 404
    db.expire_all()
    assert their_loan.lender == "Westlake Floor Plan"
    assert their_payment.amount_cents == 75_000


def test_another_users_car_cannot_go_in_a_loan(
    client: TestClient, owner: User, db: Session
) -> None:
    their_car = make_car(db, make_user(db), Stage.REPAIR)

    response = client.post("/api/loans", json=loan_body({their_car: 1_000_000}))

    assert field_errors(response) == {"shares.0.car_id": "Not found"}


@pytest.mark.parametrize("number", [999_999, 2**31, 10**24, -(10**24)])
def test_a_car_that_is_not_there_cannot_go_in_a_loan(
    client: TestClient, owner: User, db: Session, number: int
) -> None:
    """The same answer for an id that is too large for the database, at that car only."""
    car = make_car(db, owner, Stage.REPAIR)
    loan = create(client, {car: 1_000_000})
    shares = [
        {"car_id": car.id, "principal_cents": 600_000},
        {"car_id": number, "principal_cents": 400_000},
    ]

    added = client.post("/api/loans", json=loan_body({car: 1_000_000}) | {"shares": shares})
    changed = client.patch(f"/api/loans/{loan['id']}", json={"shares": shares})

    assert field_errors(added) == {"shares.1.car_id": "Not found"}
    assert field_errors(changed) == {"shares.1.car_id": "Not found"}
    assert [each["id"] for each in client.get("/api/loans").json()["loans"]] == [loan["id"]]
    assert get(client, loan["id"]) == loan


def test_loans_need_a_login(client: TestClient) -> None:
    assert client.get("/api/loans").status_code == 401
