import csv
import datetime as dt
import io
from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app import dates
from app.db import get_engine
from app.models import Car, Overhead, Stage, StageChange, User
from app.reports import (
    BidResult,
    SoldCar,
    average,
    basis_points,
    grouped,
    report,
    years,
)
from app.results import CarCosts, CostGroup, results
from tests.conftest import field_errors
from tests.factories import (
    build_car,
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
    make_user,
)

TODAY = dt.date(2026, 6, 1)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def get(client: TestClient, path: str, **params: Any) -> Any:
    response = client.get(path, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def get_report(client: TestClient, **params: Any) -> dict[str, Any]:
    return get(client, "/api/reports", **params)


def add_overhead(client: TestClient, **body: Any) -> None:
    response = client.post("/api/overhead", json={"category": "other"} | body)
    assert response.status_code == 201, response.json()


def add_bid(client: TestClient, **fields: Any) -> int:
    body = {"year": 2017, "make": "Honda", "model": "Civic"} | fields
    response = client.post("/api/cars", json=body)
    assert response.status_code == 201, response.json()
    return response.json()["id"]


def move(client: TestClient, car_id: int, **body: Any) -> None:
    response = client.post(f"/api/cars/{car_id}/stage", json=body)
    assert response.status_code == 200, response.json()


def win(client: TestClient, car_id: int, date: str) -> None:
    move(client, car_id, stage="bought", date=date, purchase_price_cents=500_000)


def lose(client: TestClient, car_id: int, date: str, **body: Any) -> None:
    move(client, car_id, stage="lost", date=date, **body)


def groups_of(body: dict[str, Any]) -> dict[str, int]:
    return {entry["group"]: entry["total_cents"] for entry in body["cost_groups"]}


def no_cost_groups(**cents: int) -> dict[str, int]:
    return {group.value: 0 for group in CostGroup} | cents


def assert_adds_up(body: dict[str, Any]) -> None:
    """The months or years, the cars, the makes, the sources and the cost groups each add up to
    the totals."""
    totals = body["totals"]
    for key in ("cars_sold", "profit_cents", "overhead_cents", "business_profit_cents"):
        assert sum(each[key] for each in body["periods"]) == totals[key], key
    assert len(body["cars"]) == totals["cars_sold"]
    assert sum(car["profit_cents"] for car in body["cars"]) == totals["profit_cents"]
    assert sum(car["total_cost_cents"] for car in body["cars"]) == totals["total_cost_cents"]
    for groups in (body["makes"], body["auction_sources"]):
        assert sum(group["cars_sold"] for group in groups) == totals["cars_sold"]
        assert sum(group["profit_cents"] for group in groups) == totals["profit_cents"]
    assert sum(groups_of(body).values()) == totals["total_cost_cents"]
    assert totals["revenue_cents"] - totals["total_cost_cents"] == totals["profit_cents"]
    assert totals["profit_cents"] - totals["overhead_cents"] == totals["business_profit_cents"]


def months(*filled: tuple[int, int, int, int, int]) -> list[dict[str, Any]]:
    """The 12 months of 2026, with (month, cars sold, profit, overhead, business profit) filled."""
    given = {month: rest for month, *rest in filled}
    return [
        {
            "year": 2026,
            "month": month,
            **dict(
                zip(
                    ("cars_sold", "profit_cents", "overhead_cents", "business_profit_cents"),
                    given.get(month, (0, 0, 0, 0)),
                    strict=True,
                )
            ),
        }
        for month in range(1, 13)
    ]


# The report of a year, worked out by hand


@pytest.fixture
def business(client: TestClient, owner: User, db: Session) -> dict[str, Car]:
    """Cars sold in 2025 and 2026, and overhead from 2024 on. Today is June 1, 2026.

    Sold in 2026:
      A  toyota, COPART: bought for 8,500.00 on March 3, sold for 12,500.00 on May 15 after 73
         days. Parts 300.00 - 50.00 refunded, shipping 400.00, selling fees 100.00.
         Cost 9,250.00, profit 3,250.00.
      B   Toyota, Copart : bought for 8,000.00 on December 1, 2025, sold for 7,000.00 on
         January 1 after 31 days. Cost 8,000.00, loss -1,000.00.
      C  Honda, no auction source: bought for 0.00 on April 1, sold for 1,500.00 on April 20
         after 19 days. Cost 0.00, profit 1,500.00.
      D  Ford, IAA: bought for 9,000.00 on March 3, sold for 11,000.00 on May 20 after 78 days,
         with a loan of 6,000.00 still open. Fees 150.00, and interest at 7.30% to today:
         6,000.00 x 0.073 / 365 = 1.20 a day for 90 days, 108.00. Cost 9,258.00, profit 1,742.00.
    Sold in 2025:
      E  Honda, IAA: bought for 8,000.00 on May 1, sold for 10,000.00 on July 10 after 70 days.
    Overhead:
      License 300.00 a year from July 1, 2024: paid in 2024 and 2025. July 1, 2026 is after today.
      Rent 500.00 a month from November 15, 2025, 600.00 from March 15, 2026. Up to May 15.
      Insurance 1,200.00 once on February 10, 2026.
    """
    march_3 = dt.date(2026, 3, 3)
    a = make_car(
        db, owner, Stage.SOLD, make="toyota", auction_source="COPART", purchase_date=march_3
    )
    make_expense(db, a, category="parts", amount_cents=30_000)
    make_expense(db, a, category="parts", amount_cents=5_000, is_refund=True)
    make_expense(db, a, category="shipping", amount_cents=40_000)
    make_expense(db, a, category="selling_fees", amount_cents=10_000, date=dt.date(2026, 5, 15))
    b = make_car(
        db,
        owner,
        Stage.SOLD,
        make=" Toyota",
        auction_source="Copart ",
        purchase_price_cents=800_000,
        purchase_date=dt.date(2025, 12, 1),
        sale_price_cents=700_000,
        sale_date=dt.date(2026, 1, 1),
    )
    c = make_car(
        db,
        owner,
        Stage.SOLD,
        make="Honda",
        purchase_price_cents=0,
        purchase_date=dt.date(2026, 4, 1),
        sale_price_cents=150_000,
        sale_date=dt.date(2026, 4, 20),
    )
    d = make_car(
        db,
        owner,
        Stage.SOLD,
        make="Ford",
        auction_source="IAA",
        purchase_price_cents=900_000,
        purchase_date=march_3,
        sale_price_cents=1_100_000,
        sale_date=dt.date(2026, 5, 20),
    )
    make_loan(db, owner, {d: 600_000}, start_date=march_3)
    e = make_car(
        db,
        owner,
        Stage.SOLD,
        make="Honda",
        auction_source="IAA",
        purchase_price_cents=800_000,
        purchase_date=dt.date(2025, 5, 1),
        sale_price_cents=1_000_000,
        sale_date=dt.date(2025, 7, 10),
    )
    add_overhead(
        client, date="2024-07-01", category="license_bond", amount_cents=30_000, repeat="yearly"
    )
    add_overhead(
        client,
        date="2025-11-15",
        category="rent_lot",
        amount_cents=50_000,
        repeat="monthly",
        amount_changes=[{"starts_on": "2026-03-15", "amount_cents": 60_000}],
    )
    add_overhead(client, date="2026-02-10", category="insurance", amount_cents=120_000)
    return {"a": a, "b": b, "c": c, "d": d, "e": e}


def test_a_year_by_hand(client: TestClient, business: dict[str, Car]) -> None:
    body = get_report(client, year=2026)

    # Revenue 12,500.00 + 7,000.00 + 1,500.00 + 11,000.00 = 32,000.00
    # Cost    9,250.00 + 8,000.00 + 0.00 + 9,258.00 = 26,508.00, profit 5,492.00
    # Overhead in 2026: rent 500.00 x 2 + 600.00 x 3, insurance 1,200.00 = 4,000.00
    # Return 5,492.00 / 26,508.00 = 20.72%. Days (73 + 31 + 19 + 78) / 4 = 50.25.
    assert body["year"] == 2026
    assert body["totals"] == {
        "revenue_cents": 3_200_000,
        "total_cost_cents": 2_650_800,
        "profit_cents": 549_200,
        "overhead_cents": 400_000,
        "business_profit_cents": 149_200,
        "cars_sold": 4,
        "average_profit_cents": 137_300,
        "average_days_held": 50,
        "return_basis_points": 2072,
    }
    assert body["periods"] == months(
        (1, 1, -100_000, 50_000, -150_000),
        (2, 0, 0, 170_000, -170_000),
        (3, 0, 0, 60_000, -60_000),
        (4, 1, 150_000, 60_000, 90_000),
        (5, 2, 499_200, 60_000, 439_200),
    )
    a, b, c, d = (business[name] for name in "abcd")
    assert [
        (car["id"], car["total_cost_cents"], car["profit_cents"], car["return_basis_points"])
        for car in body["cars"]
    ] == [
        (a.id, 925_000, 325_000, 3514),
        (d.id, 925_800, 174_200, 1882),
        # A cost of 0 has no return.
        (c.id, 0, 150_000, None),
        (b.id, 800_000, -100_000, -1250),
    ]
    assert body["cars"][0] | {"id": 0} == {
        "id": 0,
        "name": "2018 toyota Camry",
        "sale_date": "2026-05-15",
        "total_cost_cents": 925_000,
        "profit_cents": 325_000,
        "return_basis_points": 3514,
    }
    # A and B are one make and one source, written as on A, which was sold last. The return is
    # 2,250.00 / 17,250.00, not the average of 35.14% and -12.50%.
    toyota = {
        "cars_sold": 2,
        "profit_cents": 225_000,
        "average_profit_cents": 112_500,
        "return_basis_points": 1304,
        "average_days_held": 52,
    }
    ford = {
        "cars_sold": 1,
        "profit_cents": 174_200,
        "average_profit_cents": 174_200,
        "return_basis_points": 1882,
        "average_days_held": 78,
    }
    honda = {
        "cars_sold": 1,
        "profit_cents": 150_000,
        "average_profit_cents": 150_000,
        "return_basis_points": None,
        "average_days_held": 19,
    }
    assert body["makes"] == [
        {"name": "toyota", **toyota},
        {"name": "Ford", **ford},
        {"name": "Honda", **honda},
    ]
    assert body["auction_sources"] == [
        {"name": "COPART", **toyota},
        {"name": "", **honda},
        {"name": "IAA", **ford},
    ]
    assert groups_of(body) == no_cost_groups(
        purchase=2_550_000, shipping=40_000, repairs=25_000, selling=10_000, loan=25_800
    )
    assert body["years"] == [2024, 2025, 2026]
    assert_adds_up(body)


def test_this_year_when_left_out(client: TestClient, business: dict[str, Car]) -> None:
    assert get_report(client) == get_report(client, year=2026)


def test_a_year_without_sales_but_with_overhead(
    client: TestClient, business: dict[str, Car]
) -> None:
    body = get_report(client, year=2024)

    assert body["totals"] == {
        "revenue_cents": 0,
        "total_cost_cents": 0,
        "profit_cents": 0,
        "overhead_cents": 30_000,
        "business_profit_cents": -30_000,
        "cars_sold": 0,
        "average_profit_cents": None,
        "average_days_held": None,
        "return_basis_points": None,
    }
    assert [(m["month"], m["overhead_cents"]) for m in body["periods"] if m["overhead_cents"]] == [
        (7, 30_000)
    ]
    assert (body["cars"], body["makes"], body["auction_sources"]) == ([], [], [])
    assert groups_of(body) == no_cost_groups()
    assert_adds_up(body)


def test_all_time(client: TestClient, business: dict[str, Car]) -> None:
    body = get_report(client, all_time="true")

    # 2026 and car E: revenue 32,000.00 + 10,000.00, cost 26,508.00 + 8,000.00, profit
    # 5,492.00 + 2,000.00 = 7,492.00. Overhead 300.00 + 1,300.00 + 4,000.00 = 5,600.00.
    # Days (201 + 70) / 5 = 54.2.
    assert body["year"] is None
    assert body["totals"] == {
        "revenue_cents": 4_200_000,
        "total_cost_cents": 3_450_800,
        "profit_cents": 749_200,
        "overhead_cents": 560_000,
        "business_profit_cents": 189_200,
        "cars_sold": 5,
        "average_profit_cents": 149_840,
        "average_days_held": 54,
        "return_basis_points": 2171,
    }
    assert body["periods"] == [
        {
            "year": 2024,
            "month": None,
            "cars_sold": 0,
            "profit_cents": 0,
            "overhead_cents": 30_000,
            "business_profit_cents": -30_000,
        },
        {
            "year": 2025,
            "month": None,
            "cars_sold": 1,
            "profit_cents": 200_000,
            "overhead_cents": 130_000,
            "business_profit_cents": 70_000,
        },
        {
            "year": 2026,
            "month": None,
            "cars_sold": 4,
            "profit_cents": 549_200,
            "overhead_cents": 400_000,
            "business_profit_cents": 149_200,
        },
    ]
    # E is a Honda from IAA.
    assert [(g["name"], g["cars_sold"]) for g in body["makes"]] == [
        ("Honda", 2),
        ("toyota", 2),
        ("Ford", 1),
    ]
    assert [(g["name"], g["cars_sold"]) for g in body["auction_sources"]] == [
        ("COPART", 2),
        ("IAA", 2),
        ("", 1),
    ]
    assert body["years"] == [2024, 2025, 2026]
    assert_adds_up(body)


def test_the_same_figures_as_the_other_screens(
    client: TestClient, business: dict[str, Car]
) -> None:
    body = get_report(client, year=2026)
    totals = body["totals"]

    # Each car as on its own page.
    for car in body["cars"]:
        page = get(client, f"/api/cars/{car['id']}/results")
        assert (page["total_cost_cents"], page["profit_cents"], page["return_basis_points"]) == (
            car["total_cost_cents"],
            car["profit_cents"],
            car["return_basis_points"],
        )

    # The cars sold download: its totals, and each car.
    response = client.get("/api/export/cars.csv", params={"year": 2026})
    assert response.status_code == 200
    rows = list(csv.DictReader(io.StringIO(response.content.decode().removeprefix("\ufeff"))))
    *cars, total = rows

    def cents(cell: str) -> int:
        return int(Decimal(cell) * 100)

    assert cents(total["Sale price"]) == totals["revenue_cents"]
    assert cents(total["Total cost"]) == totals["total_cost_cents"]
    assert cents(total["Profit"]) == totals["profit_cents"]
    assert [
        cents(total[column])
        for column in (
            "Purchase price",
            "Auction fees",
            "Shipping",
            "Repairs",
            "Selling",
            "Other costs",
            "Loan cost",
        )
    ] == list(groups_of(body).values())
    assert sorted((row["Car"], cents(row["Profit"])) for row in cars) == sorted(
        (car["name"], car["profit_cents"]) for car in body["cars"]
    )

    # The overhead of the year, and by month.
    year = get(client, "/api/overhead/year", year=2026)
    assert year["total_cents"] == totals["overhead_cents"]
    assert [m["total_cents"] for m in year["months"]] == [
        m["overhead_cents"] for m in body["periods"]
    ]

    # The home screen, for this year.
    summary = get(client, "/api/summary")
    assert (
        summary["profit_cents"],
        summary["cars_sold"],
        summary["average_profit_cents"],
        summary["average_days_held"],
    ) == (
        totals["profit_cents"],
        totals["cars_sold"],
        totals["average_profit_cents"],
        totals["average_days_held"],
    )


# Edge cases


def test_no_data(client: TestClient, owner: User) -> None:
    body = get_report(client)

    assert body == {
        "year": 2026,
        "totals": {
            "revenue_cents": 0,
            "total_cost_cents": 0,
            "profit_cents": 0,
            "overhead_cents": 0,
            "business_profit_cents": 0,
            "cars_sold": 0,
            "average_profit_cents": None,
            "average_days_held": None,
            "return_basis_points": None,
        },
        "periods": months(),
        "cars": [],
        "makes": [],
        "auction_sources": [],
        "cost_groups": [{"group": group.value, "total_cents": 0} for group in CostGroup],
        "bids": {
            "won": 0,
            "lost": 0,
            "win_rate_basis_points": None,
            "average_above_max_bid_cents": None,
            "above_max_bid_cars": 0,
        },
        "years": [2026],
    }
    all_time = get_report(client, all_time="true")
    assert all_time["periods"] == [
        {
            "year": 2026,
            "month": None,
            "cars_sold": 0,
            "profit_cents": 0,
            "overhead_cents": 0,
            "business_profit_cents": 0,
        }
    ]
    assert all_time["years"] == [2026]


def test_sales_on_the_first_and_last_day_of_a_year(
    client: TestClient, owner: User, db: Session
) -> None:
    bought = {"purchase_date": dt.date(2024, 12, 1), "purchase_price_cents": 800_000}
    first = make_car(db, owner, Stage.SOLD, **bought, sale_date=dt.date(2025, 1, 1))
    last = make_car(db, owner, Stage.SOLD, **bought, sale_date=dt.date(2025, 12, 31))

    body = get_report(client, year=2025)

    assert [(m["month"], m["cars_sold"]) for m in body["periods"] if m["cars_sold"]] == [
        (1, 1),
        (12, 1),
    ]
    # Both made 4,500.00. On a tie the later sale comes first.
    assert [car["id"] for car in body["cars"]] == [last.id, first.id]
    assert body["years"] == [2025, 2026]
    assert_adds_up(body)
    for year in (2024, 2026):
        assert get_report(client, year=year)["totals"]["cars_sold"] == 0


def test_only_a_loss(client: TestClient, owner: User, db: Session) -> None:
    make_car(db, owner, Stage.SOLD, sale_price_cents=800_000)

    totals = get_report(client)["totals"]

    # Bought for 8,500.00: -500.00 is -5.88%.
    assert (totals["profit_cents"], totals["average_profit_cents"]) == (-50_000, -50_000)
    assert totals["return_basis_points"] == -588


def test_only_cars_that_cost_0(client: TestClient, owner: User, db: Session) -> None:
    make_car(db, owner, Stage.SOLD, purchase_price_cents=0)

    body = get_report(client)

    assert body["totals"]["total_cost_cents"] == 0
    assert body["totals"]["return_basis_points"] is None
    assert body["makes"][0]["return_basis_points"] is None
    assert body["cars"][0]["return_basis_points"] is None


def test_a_loan_paid_off_with_the_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {car: 600_000})
    response = client.post(
        f"/api/cars/{car.id}/sale",
        json={"sale_price_cents": 1_250_000, "sale_date": "2026-05-15", "pay_off_loans": True},
    )
    assert response.status_code == 200, response.json()

    body = get_report(client)

    page = get(client, f"/api/cars/{car.id}/results")
    assert body["cars"][0]["profit_cents"] == page["profit_cents"]
    assert groups_of(body)["loan"] == next(
        g["total_cents"] for g in page["cost_groups"] if g["group"] == "loan"
    )


def test_an_undone_sale_is_left_out(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD)
    kept = make_car(db, owner, Stage.SOLD)
    assert client.delete(f"/api/cars/{car.id}/sale").status_code == 200

    body = get_report(client)

    assert [line["id"] for line in body["cars"]] == [kept.id]
    assert body["totals"]["cars_sold"] == 1


def test_only_the_users_own_figures(client: TestClient, owner: User, db: Session) -> None:
    someone_else = make_user(db)
    make_car(db, someone_else, Stage.SOLD)
    make_car(db, someone_else, Stage.LOST)
    db.add(
        Overhead(
            user_id=someone_else.id, date=dt.date(2023, 1, 1), category="other", amount_cents=10_000
        )
    )
    db.commit()

    body = get_report(client, all_time="true")

    assert body["totals"]["cars_sold"] == 0
    assert body["totals"]["overhead_cents"] == 0
    assert (body["bids"]["won"], body["bids"]["lost"]) == (0, 0)
    assert body["years"] == [2026]


# Bids


def test_bids(client: TestClient, owner: User, db: Session) -> None:
    # Won in 2026, and sold later: dated its purchase date either way.
    won = add_bid(client)
    win(client, won, "2026-02-01")
    # Lost: 6,000.00 - 5,500.00 = 500.00, and 5,000.01 - 4,700.00 = 300.01 above the maximum bid.
    lose(client, add_bid(client, max_bid_cents=550_000), "2026-03-10", lost_sold_for_cents=600_000)
    lose(client, add_bid(client, max_bid_cents=470_000), "2026-04-01", lost_sold_for_cents=500_001)
    # Lost without a maximum bid, or without a final price: counted, but not in the average.
    lose(client, add_bid(client), "2026-04-02", lost_sold_for_cents=500_000)
    lose(client, add_bid(client, max_bid_cents=500_000), "2026-04-03")
    # Lost in 2025.
    lose(client, add_bid(client, max_bid_cents=100_000), "2025-08-01", lost_sold_for_cents=1)
    # A win undone: back in bidding, so neither.
    undone = add_bid(client)
    win(client, undone, "2026-02-02")
    assert client.delete(f"/api/cars/{undone}/purchase").status_code == 200
    # Still in bidding, and bought without bidding: neither.
    add_bid(client)
    make_car(db, owner, Stage.BOUGHT)
    make_car(db, owner, Stage.SOLD)

    bids = get_report(client)["bids"]

    # Won 1 of 5. Average above the maximum bid (500.00 + 300.01) / 2 = 400.005.
    assert bids == {
        "won": 1,
        "lost": 4,
        "win_rate_basis_points": 2000,
        "average_above_max_bid_cents": 40_001,
        "above_max_bid_cars": 2,
    }
    assert get_report(client, year=2025)["bids"] == {
        "won": 0,
        "lost": 1,
        "win_rate_basis_points": 0,
        # 0.01 - 1,000.00: the car went for less than our maximum.
        "average_above_max_bid_cents": -99_999,
        "above_max_bid_cars": 1,
    }
    assert get_report(client, all_time="true")["bids"]["lost"] == 5
    # The first bid result was in 2025.
    assert get_report(client)["years"] == [2025, 2026]


def test_a_lost_car_back_in_bidding_and_won(client: TestClient, owner: User) -> None:
    car = add_bid(client)
    lose(client, car, "2026-01-10")
    move(client, car, stage="bidding", date="2026-02-01")
    win(client, car, "2026-03-01")

    bids = get_report(client)["bids"]

    assert (bids["won"], bids["lost"], bids["win_rate_basis_points"]) == (1, 0, 10_000)


# The request


def test_a_year_and_all_time_together_are_refused(client: TestClient, owner: User) -> None:
    response = client.get("/api/reports", params={"year": 2026, "all_time": "true"})

    assert field_errors(response) == {"all_time": "Choose a year or all time, not both"}


@pytest.mark.parametrize("year", ["1899", "10000", "next"])
def test_invalid_years_are_refused(client: TestClient, owner: User, year: str) -> None:
    assert client.get("/api/reports", params={"year": year}).status_code == 422


def test_needs_a_login(client: TestClient) -> None:
    assert client.get("/api/reports").status_code == 401


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def add_cars(db: Session, owner: User) -> None:
    """A sold car with expenses and a loan, a lost bid, a won one and a car in repair."""
    sold = make_car(db, owner, Stage.SOLD)
    make_expense(db, sold)
    make_expense(db, sold, is_refund=True, amount_cents=1_000)
    loan = make_loan(db, owner, {sold: 500_000})
    make_loan_payment(db, loan)
    make_car(db, owner, Stage.LOST, max_bid_cents=1, lost_sold_for_cents=2)
    won = build_car(owner, Stage.REPAIR)
    won.stage_changes = [
        StageChange(stage=Stage.BIDDING, date=dt.date(2026, 3, 1)),
        StageChange(stage=Stage.REPAIR, date=dt.date(2026, 3, 3)),
    ]
    db.add(won)
    db.commit()


def test_queries_do_not_grow_with_the_cars(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    add_overhead(client, date="2025-01-15", amount_cents=10_000, repeat="monthly")
    add_cars(db, owner)
    queries.clear()
    get_report(client)
    get_report(client, all_time="true")
    few = len(queries)

    for _ in range(5):
        add_cars(db, owner)
    queries.clear()
    body = get_report(client)
    get_report(client, all_time="true")

    assert body["totals"]["cars_sold"] == 6
    assert (body["bids"]["won"], body["bids"]["lost"]) == (6, 6)
    assert len(queries) == few


# The math on its own


def sold(car_id: int, sale_date: dt.date, sale_cents: int, name: str | None) -> SoldCar:
    costs = CarCosts(
        purchase_price_cents=100_000,
        purchase_date=dt.date(2026, 1, 1),
        expenses_cents={},
        loan_cost_cents=0,
        loan_cash_cents=0,
        sale_price_cents=sale_cents,
        sale_date=sale_date,
    )
    return SoldCar(
        id=car_id,
        name=f"Car {car_id}",
        make=name or "",
        auction_source=name,
        sale_date=sale_date,
        sale_price_cents=sale_cents,
        results=results(costs, TODAY),
    )


def test_groups_are_named_as_on_the_car_sold_last() -> None:
    cars = [
        sold(1, dt.date(2026, 2, 1), 110_000, "copart"),
        # The same day: the car added later counts as sold last.
        sold(3, dt.date(2026, 3, 1), 120_000, " Copart "),
        sold(2, dt.date(2026, 3, 1), 130_000, "COPART"),
        sold(4, dt.date(2026, 1, 1), 90_000, "Manheim"),
        sold(5, dt.date(2026, 1, 1), 90_000, None),
        sold(6, dt.date(2026, 1, 1), 90_000, "acv"),
    ]

    found = grouped(cars, lambda car: car.auction_source)

    # Most cars first, then by name, in any case.
    assert [(g.name, g.cars_sold) for g in found] == [
        ("Copart", 3),
        ("", 1),
        ("acv", 1),
        ("Manheim", 1),
    ]
    # 100.00 + 200.00 + 300.00 on 3,000.00 is 20%.
    assert (found[0].profit_cents, found[0].return_basis_points) == (60_000, 2000)


def test_ties_put_the_later_sale_first() -> None:
    cars = [
        sold(1, dt.date(2026, 2, 1), 110_000, None),
        sold(2, dt.date(2026, 3, 1), 110_000, None),
        sold(3, dt.date(2026, 1, 1), 120_000, None),
    ]

    lines = report(cars, [], [], 2026, TODAY).cars

    assert [line.id for line in lines] == [3, 2, 1]


def test_averages_round_half_up_only_at_the_end() -> None:
    assert average(5, 2) == 3
    assert average(-5, 2) == -3
    assert average(1, 0) is None
    assert basis_points(1, 3) == 3333
    assert basis_points(2, 3) == 6667
    assert basis_points(1, 0) is None


def test_years_reach_a_later_sale_so_all_time_adds_up() -> None:
    later = sold(1, dt.date(2027, 2, 1), 110_000, None)
    lost = BidResult(date=dt.date(2023, 5, 1), won=False)

    assert years([], [], [], TODAY) == [2026]
    assert years([later], [], [lost], TODAY) == [2023, 2024, 2025, 2026, 2027]
    all_time = report([later], [], [lost], None, TODAY)
    assert sum(each.cars_sold for each in all_time.periods) == all_time.totals.cars_sold == 1
