import csv
import datetime as dt
import io
import json
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import dates
from app.api.export import COST_COLUMNS, EXPORTED, NOT_EXPORTED
from app.db import Base
from app.export import csv_text, dollars
from app.models import (
    AlertSnooze,
    BidDefaults,
    BidEstimate,
    Car,
    DealerLicense,
    ExpenseCategory,
    LoginFailure,
    PaperworkItem,
    Stage,
    User,
    UserSession,
)
from app.results import CostGroup, results_of_cars
from tests.factories import make_car, make_expense, make_loan, make_loan_payment, make_user

TODAY = dt.date(2026, 6, 1)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def read_csv(text: str) -> list[list[str]]:
    assert text.startswith("\ufeff")
    return list(csv.reader(io.StringIO(text.removeprefix("\ufeff"), newline="")))


def download(client: TestClient, path: str) -> list[list[str]]:
    response = client.get(path)
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.headers["content-disposition"].startswith("attachment; filename=")
    return read_csv(response.content.decode())


def cents(cell: str) -> int:
    return int(Decimal(cell) * 100)


def by_header(rows: list[list[str]]) -> list[dict[str, str]]:
    header, *body = rows
    return [dict(zip(header, row, strict=True)) for row in body]


# Writing CSV


def test_csv_quotes_commas_quotes_and_line_breaks() -> None:
    values = ['Civic, "EX"', "first line\nsecond line", "a\r\nb", "plain"]

    rows = read_csv(csv_text(["Text"], [[value] for value in values]))

    assert rows == [["Text"], *([value] for value in values)]


@pytest.mark.parametrize(
    "value", ["=1+2", "+1", "-1", "@SUM(A1)", "\tTAB", "\r=1", '=HYPERLINK("http://x","y")']
)
def test_csv_text_that_looks_like_a_formula_is_kept_as_text(value: str) -> None:
    rows = read_csv(csv_text(["Text"], [[value]]))

    assert rows[1] == [f"'{value}"]


def test_csv_keeps_numbers_as_numbers() -> None:
    rows = read_csv(
        csv_text(
            ["Loss", "Zero", "Days", "Date", "Empty"],
            [[dollars(-123_456), dollars(0), -3, dt.date(2026, 5, 15), None]],
        )
    )

    assert rows[1] == ["-1234.56", "0.00", "-3", "2026-05-15", ""]


@pytest.mark.parametrize(
    ("amount", "shown"),
    [(5, "0.05"), (-5, "-0.05"), (100_000, "1000.00"), (123_456_789, "1234567.89")],
)
def test_dollars(amount: int, shown: str) -> None:
    assert str(dollars(amount)) == shown


# The year's files


@pytest.fixture
def sold_cars(db: Session, owner: User) -> list[Car]:
    """Two cars sold this year, one at a loss. Also one sold last year, one listed, one not ours."""
    civic = make_car(
        db,
        owner,
        Stage.SOLD,
        make="Honda",
        model='Civic, "EX"',
        vin="1HGCM82633A004352",
        purchase_date=dt.date(2026, 3, 3),
        sale_date=dt.date(2026, 5, 15),
        auction_source="Copart",
        buyer_name="Jane Buyer",
    )
    make_expense(db, civic, category=ExpenseCategory.AUCTION_FEES, amount_cents=61_000)
    make_expense(db, civic, category=ExpenseCategory.PARTS, amount_cents=23_450)
    make_expense(
        db,
        civic,
        category=ExpenseCategory.PARTS,
        description="=1+2\nsold the old bumper",
        amount_cents=5_000,
        is_refund=True,
        date=dt.date(2026, 4, 1),
    )
    make_expense(
        db,
        civic,
        category=ExpenseCategory.SELLING_FEES,
        amount_cents=9_900,
        date=dt.date(2026, 5, 15),
    )
    loan = make_loan(db, owner, {civic: 800_000}, notes="Floor plan, line 1")
    make_loan_payment(db, loan)
    make_loan_payment(db, loan, date=dt.date(2026, 5, 15), amount_cents=300_000, car_id=civic.id)

    loss = make_car(
        db,
        owner,
        Stage.SOLD,
        trim="@SUM(A1)",
        purchase_price_cents=900_000,
        purchase_date=dt.date(2026, 2, 1),
        sale_price_cents=800_000,
        sale_date=dt.date(2026, 3, 20),
        buyer_name="+1 Cash Cars",
    )
    make_expense(db, loss, category=ExpenseCategory.SHIPPING, amount_cents=45_000)
    last_year = make_car(
        db,
        owner,
        Stage.SOLD,
        purchase_date=dt.date(2025, 10, 1),
        sale_date=dt.date(2025, 11, 1),
    )
    make_expense(db, last_year, date=dt.date(2025, 10, 5))
    make_car(db, owner, Stage.LISTED, purchase_date=dt.date(2026, 4, 1))
    make_car(db, make_user(db), Stage.SOLD)
    return [civic, loss]


def test_cars_sold_match_the_results(
    client: TestClient, db: Session, owner: User, sold_cars: list[Car]
) -> None:
    civic, loss = sold_cars

    rows = by_header(download(client, "/api/export/cars.csv?year=2026"))

    *cars, total = rows
    assert [row["Sale date"] for row in cars] == ["2026-03-20", "2026-05-15"]
    assert [row["Car"] for row in cars] == ["2018 Toyota Camry @SUM(A1)", '2018 Honda Civic, "EX"']
    assert cars[1]["VIN"] == "1HGCM82633A004352"
    assert (cars[1]["Purchase date"], cars[1]["Days held"]) == ("2026-03-03", "73")
    figures = results_of_cars(db, [loss, civic], TODAY)
    for car, row in zip([loss, civic], cars, strict=True):
        result = figures[car.id]
        assert cents(row["Sale price"]) == car.sale_price_cents
        assert {group: cents(row[name]) for group, name in COST_COLUMNS.items()} == dict(
            result.cost_by_group
        )
        assert cents(row["Total cost"]) == result.total_cost_cents
        assert cents(row["Profit"]) == result.profit_cents
    assert cars[0]["Profit"] == "-1450.00"
    assert total["Sale date"] == "Total"
    for name in ["Sale price", *COST_COLUMNS.values(), "Total cost", "Profit"]:
        assert cents(total[name]) == sum(cents(row[name]) for row in cars)
    assert cents(total["Profit"]) == sum(figures[car.id].profit_cents or 0 for car in sold_cars)
    # The same profit as the home screen's, for this year.
    assert cents(total["Profit"]) == client.get("/api/summary").json()["profit_cents"]


def test_every_cost_group_has_a_column() -> None:
    assert list(COST_COLUMNS) == list(CostGroup)


def test_cars_sold_this_year_when_no_year_is_given(
    client: TestClient, sold_cars: list[Car]
) -> None:
    response = client.get("/api/export/cars.csv")

    assert response.headers["content-disposition"] == 'attachment; filename="cars-sold-2026.csv"'
    assert len(read_csv(response.text)) == 1 + 2 + 1


def test_no_cars_sold_is_a_total_of_zero(client: TestClient, owner: User) -> None:
    rows = download(client, "/api/export/cars.csv?year=2024")

    assert rows[1:] == [["Total", "", "", "", "", *["0.00"] * 10]]


@pytest.fixture
def overhead(client: TestClient, owner: User) -> None:
    """Insurance every month from January, a tool last year, and rent from after today."""
    for body in [
        {
            "date": "2026-01-10",
            "category": "insurance",
            "vendor": "Progressive, Inc.",
            "description": 'The "full" cover\nfor the lot',
            "amount_cents": 12_000,
            "repeat": "monthly",
            "amount_changes": [{"starts_on": "2026-04-10", "amount_cents": 15_000}],
        },
        {"date": "2025-12-01", "category": "tools_equipment", "amount_cents": 89_900},
        {"date": "2026-07-01", "category": "rent_lot", "vendor": "-Lot", "amount_cents": 50_000},
    ]:
        assert client.post("/api/overhead", json=body).status_code == 201


@pytest.mark.usefixtures("overhead")
def test_overhead_matches_the_year_totals(client: TestClient) -> None:
    rows = by_header(download(client, "/api/export/overhead.csv?year=2026"))

    *payments, total = rows
    assert [(row["Date"], cents(row["Amount"])) for row in payments] == [
        ("2026-01-10", 12_000),
        ("2026-02-10", 12_000),
        ("2026-03-10", 12_000),
        ("2026-04-10", 15_000),
        ("2026-05-10", 15_000),
    ]
    assert payments[0] == {
        "Date": "2026-01-10",
        "Category": "insurance",
        "Description": 'The "full" cover\nfor the lot',
        "Vendor": "Progressive, Inc.",
        "Repeats": "monthly",
        "Amount": "120.00",
    }
    year = client.get("/api/overhead/year?year=2026").json()
    assert cents(total["Amount"]) == year["total_cents"] == 66_000
    assert total["Date"] == "Total"


@pytest.mark.usefixtures("overhead")
def test_transactions_of_a_year(client: TestClient, sold_cars: list[Car]) -> None:
    rows = by_header(download(client, "/api/export/transactions.csv?year=2026"))

    def short(row: dict[str, str]) -> tuple[str, ...]:
        return (row["Date"], row["Type"], row["Car"], row["Money in"], row["Money out"])

    civic = '2018 Honda Civic, "EX"'
    loss = "2018 Toyota Camry @SUM(A1)"
    assert [short(row) for row in rows] == [
        ("2026-01-10", "Overhead", "", "", "120.00"),
        ("2026-02-01", "Purchase", loss, "", "9000.00"),
        ("2026-02-10", "Overhead", "", "", "120.00"),
        ("2026-03-03", "Purchase", civic, "", "8500.00"),
        ("2026-03-03", "Expense", civic, "", "610.00"),
        ("2026-03-03", "Expense", civic, "", "234.50"),
        ("2026-03-03", "Expense", loss, "", "450.00"),
        ("2026-03-03", "Loan received", civic, "8000.00", ""),
        ("2026-03-03", "Lender fees", civic, "", "150.00"),
        ("2026-03-10", "Overhead", "", "", "120.00"),
        ("2026-03-20", "Sale", loss, "8000.00", ""),
        ("2026-04-01", "Refund", civic, "50.00", ""),
        ("2026-04-01", "Purchase", "2018 Toyota Camry", "", "8500.00"),
        ("2026-04-03", "Loan payment", civic, "", "750.00"),
        ("2026-04-10", "Overhead", "", "", "150.00"),
        ("2026-05-10", "Overhead", "", "", "150.00"),
        ("2026-05-15", "Sale", civic, "12500.00", ""),
        ("2026-05-15", "Expense", civic, "", "99.00"),
        ("2026-05-15", "Loan payment", civic, "", "3000.00"),
    ]
    refund = rows[11]
    assert refund["Category"] == "parts"
    assert refund["Description"] == "'=1+2\nsold the old bumper"
    assert (rows[1]["Paid to or by"], rows[16]["Paid to or by"]) == ("", "Jane Buyer")
    assert rows[3]["Paid to or by"] == "Copart"
    # Only text at the start of a cell can run as a formula.
    assert rows[10]["Paid to or by"] == "'+1 Cash Cars"
    assert rows[7]["Description"] == "Floor plan, line 1"
    assert rows[7]["Paid to or by"] == "Westlake Floor Plan"
    assert rows[3]["VIN"] == "1HGCM82633A004352"
    assert rows[0]["Paid to or by"] == "Progressive, Inc."


def test_a_loan_payment_names_every_car_of_the_loan(
    client: TestClient, db: Session, owner: User
) -> None:
    first = make_car(db, owner, Stage.BOUGHT, vin="1HGCM82633A004352")
    second = make_car(db, owner, Stage.BOUGHT, make="Ford", model="Focus")
    loan = make_loan(db, owner, {first: 400_000, second: 400_000}, fees_cents=0)
    make_loan_payment(db, loan)

    rows = by_header(download(client, "/api/export/transactions.csv?year=2026"))

    loan_rows = [row for row in rows if row["Type"].startswith("Loan")]
    assert [(row["Type"], row["Car"], row["VIN"]) for row in loan_rows] == [
        ("Loan received", "2018 Toyota Camry; 2018 Ford Focus", "1HGCM82633A004352"),
        ("Loan payment", "2018 Toyota Camry; 2018 Ford Focus", "1HGCM82633A004352"),
    ]
    assert "Lender fees" not in {row["Type"] for row in rows}


@pytest.mark.parametrize("file", ["cars", "overhead", "transactions"])
def test_a_year_is_a_real_year(client: TestClient, owner: User, file: str) -> None:
    assert client.get(f"/api/export/{file}.csv?year=99999").status_code == 422


# All data


def test_all_data_holds_every_table_but_logins() -> None:
    exported = {model.__tablename__ for model in EXPORTED}

    assert exported.isdisjoint(NOT_EXPORTED)
    assert exported | set(NOT_EXPORTED) == set(Base.metadata.tables)


def test_all_data_is_the_users_own_without_logins(
    client: TestClient, db: Session, owner: User, sold_cars: list[Car]
) -> None:
    civic = sold_cars[0]
    db.add(
        BidDefaults(
            user_id=owner.id,
            auction_fee_basis_points=1250,
            auction_fee_fixed_cents=0,
            target_profit_cents=100_000,
        )
    )
    db.add(
        BidEstimate(
            car_id=civic.id,
            repairs_cents=0,
            shipping_cents=0,
            selling_costs_cents=0,
            other_costs_cents=0,
            auction_fee_basis_points=0,
            auction_fee_fixed_cents=0,
            target_profit_cents=0,
        )
    )
    db.add(LoginFailure(email=owner.email))
    db.commit()
    added = client.post(
        "/api/overhead",
        json={
            "date": "2026-01-10",
            "category": "insurance",
            "amount_cents": 12_000,
            "repeat": "monthly",
            "amount_changes": [{"starts_on": "2026-04-10", "amount_cents": 15_000}],
        },
    )
    assert added.status_code == 201
    other = db.scalar(select(User).where(User.id != owner.id))
    assert other is not None
    db.add(
        BidDefaults(
            user_id=other.id,
            auction_fee_basis_points=1,
            auction_fee_fixed_cents=0,
            target_profit_cents=1,
        )
    )
    db.commit()

    response = client.get("/api/export/data.json")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert (
        response.headers["content-disposition"]
        == 'attachment; filename="car-flip-tracker-2026-06-01.json"'
    )
    data = json.loads(response.content)
    assert set(data) == {"exported_at", "user", *(model.__tablename__ for model in EXPORTED)}
    assert data["user"] == {"email": owner.email, "created_at": owner.created_at.isoformat()}
    owned_cars = {car.id for car in db.scalars(select(Car).where(Car.user_id == owner.id))}
    assert {car["id"] for car in data["cars"]} == owned_cars
    assert len(owned_cars) == 4
    assert {change["car_id"] for change in data["stage_changes"]} == owned_cars
    assert len(data["expenses"]) == 6
    assert {expense["car_id"] for expense in data["expenses"]} <= owned_cars
    assert len(data["loans"]) == len(data["loan_shares"]) == 1
    assert len(data["loan_payments"]) == 2
    assert len(data["overhead"]) == len(data["overhead_amount_changes"]) == 1
    assert data["bid_defaults"] == [
        {
            "auction_fee_basis_points": 1250,
            "auction_fee_fixed_cents": 0,
            "target_profit_cents": 100_000,
            "target_profit_basis_points": None,
            "updated_at": data["bid_defaults"][0]["updated_at"],
        }
    ]
    assert [estimate["car_id"] for estimate in data["bid_estimates"]] == [civic.id]
    civic_row = next(car for car in data["cars"] if car["id"] == civic.id)
    assert civic_row["model"] == 'Civic, "EX"'
    assert (civic_row["sale_date"], civic_row["sale_price_cents"]) == ("2026-05-15", 1_250_000)
    # Nothing about logging in, and no other user.
    text = response.text
    assert owner.password_hash not in text
    for row in db.scalars(select(UserSession)):
        assert row.token_hash not in text
    assert other.email not in text
    for word in ("password", "token", "session", "login", "user_id"):
        assert word not in text


def test_all_data_holds_the_users_own_dealer_license(
    client: TestClient, db: Session, owner: User
) -> None:
    other = make_user(db)
    db.add(DealerLicense(user_id=other.id, number="OTHER-1", expiry_date=dt.date(2027, 1, 1)))
    db.commit()
    data = json.loads(client.get("/api/export/data.json").content)
    assert data["dealer_licenses"] == []

    saved = client.put(
        "/api/dealer-license", json={"number": "VI-1234567", "expiry_date": "2027-03-31"}
    )
    assert saved.status_code == 200

    response = client.get("/api/export/data.json")
    data = json.loads(response.content)
    row = db.get_one(DealerLicense, owner.id)
    assert data["dealer_licenses"] == [
        {
            "number": "VI-1234567",
            "expiry_date": "2027-03-31",
            "created_at": row.created_at.isoformat(),
            "updated_at": row.updated_at.isoformat(),
        }
    ]
    assert "OTHER-1" not in response.text


def test_all_data_holds_the_users_own_paperwork(
    client: TestClient, db: Session, owner: User
) -> None:
    other = make_car(db, make_user(db), Stage.SOLD)
    db.add(PaperworkItem(car_id=other.id, name="Their keys", note="OTHER-NOTE"))
    db.commit()
    car = make_car(db, owner, Stage.SOLD)
    done = client.put(
        f"/api/cars/{car.id}/paperwork/notice_of_sale",
        json={"state": "done", "date": "2026-05-20", "note": "Filed online"},
    )
    assert done.status_code == 200
    added = client.post(
        f"/api/cars/{car.id}/paperwork", json={"name": "Keys", "state": "not_needed"}
    )
    assert added.status_code == 201

    response = client.get("/api/export/data.json")

    rows = json.loads(response.content)["paperwork_items"]
    saved = db.scalars(
        select(PaperworkItem).where(PaperworkItem.car_id == car.id).order_by(PaperworkItem.id)
    ).all()
    assert rows == [
        {
            "id": row.id,
            "car_id": car.id,
            "item": item,
            "name": name,
            "date": date,
            "not_needed": not_needed,
            "note": note,
            "created_at": row.created_at.isoformat(),
            "updated_at": row.updated_at.isoformat(),
        }
        for row, (item, name, date, not_needed, note) in zip(
            saved,
            [
                ("notice_of_sale", None, "2026-05-20", False, "Filed online"),
                (None, "Keys", None, True, None),
            ],
            strict=True,
        )
    ]
    assert "Their keys" not in response.text
    assert "OTHER-NOTE" not in response.text


def test_all_data_holds_the_users_own_snoozes_and_pickup_deadlines(
    client: TestClient, db: Session, owner: User
) -> None:
    other = make_user(db)
    theirs = make_car(db, other, Stage.BOUGHT, pickup_deadline=TODAY)
    car = make_car(db, owner, Stage.BOUGHT, pickup_deadline=TODAY, purchase_date=TODAY)
    for user, about in [(other, theirs), (owner, car)]:
        db.add(
            AlertSnooze(
                user_id=user.id,
                kind="pickup",
                car_id=about.id,
                date=TODAY,
                until=dt.date(2026, 6, 4),
            )
        )
    db.commit()

    data = json.loads(client.get("/api/export/data.json").content)

    row = db.scalars(select(AlertSnooze).where(AlertSnooze.user_id == owner.id)).one()
    assert data["alert_snoozes"] == [
        {
            "id": row.id,
            "kind": "pickup",
            "car_id": car.id,
            "loan_id": None,
            "date": "2026-06-01",
            "until": "2026-06-04",
            "created_at": row.created_at.isoformat(),
            "updated_at": row.updated_at.isoformat(),
        }
    ]
    assert [car["pickup_deadline"] for car in data["cars"]] == ["2026-06-01"]


@pytest.mark.parametrize(
    "path",
    [
        "/api/export/cars.csv",
        "/api/export/overhead.csv",
        "/api/export/transactions.csv",
        "/api/export/data.json",
    ],
)
def test_downloads_need_a_login(client: TestClient, path: str) -> None:
    assert client.get(path).status_code == 401
