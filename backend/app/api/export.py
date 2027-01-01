"""Downloads: the files the accountant needs for a year, and all of a user's data to take elsewhere.
What each file holds is in "Exports" in docs/domain.md.

The figures come from app/results.py and app/overhead.py, like on every screen, so the totals match.
"""

import datetime as dt
import json
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response
from fastapi.encoders import jsonable_encoder
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session, selectinload

from app import dates
from app.api.cars import Db
from app.api.overhead import year_payments
from app.api.security import CurrentSession
from app.export import Cell, csv_text, dollars
from app.models import (
    PURCHASED_STAGES,
    AlertSnooze,
    BidDefaults,
    BidEstimate,
    Car,
    CarNote,
    DealerLicense,
    Expense,
    Loan,
    LoanPayment,
    LoanShare,
    Offer,
    Overhead,
    OverheadAmountChange,
    PaperworkItem,
    Stage,
    StageChange,
    StoredFile,
    User,
)
from app.results import CarResults, CostGroup, results_of_cars

router = APIRouter(prefix="/export")

# This year in APP_TIMEZONE when left out.
Year = Annotated[int | None, Query(ge=1900, le=9999)]

# The column of each cost group in the cars sold, in the order of the groups.
COST_COLUMNS = {
    CostGroup.PURCHASE: "Purchase price",
    CostGroup.AUCTION_FEES: "Auction fees",
    CostGroup.SHIPPING: "Shipping",
    CostGroup.REPAIRS: "Repairs",
    CostGroup.SELLING: "Selling",
    CostGroup.OTHER: "Other costs",
    CostGroup.LOAN: "Loan cost",
}

CARS_HEADER = [
    "Sale date",
    "Car",
    "VIN",
    "Purchase date",
    "Days held",
    "Sale price",
    *COST_COLUMNS.values(),
    "Total cost",
    "Profit",
]
OVERHEAD_HEADER = ["Date", "Category", "Description", "Vendor", "Repeats", "Amount"]
TRANSACTIONS_HEADER = [
    "Date",
    "Type",
    "Category",
    "Car",
    "VIN",
    "Description",
    "Paid to or by",
    "Money in",
    "Money out",
]

# Every table with a user's data, in the full download. The user is only their email and when
# they were added. Nothing about logging in is exported: no password, session or failed login.
EXPORTED: tuple[Any, ...] = (
    Car,
    CarNote,
    StageChange,
    Expense,
    BidDefaults,
    BidEstimate,
    Loan,
    LoanShare,
    LoanPayment,
    Overhead,
    OverheadAmountChange,
    DealerLicense,
    PaperworkItem,
    Offer,
    AlertSnooze,
    StoredFile,
)
NOT_EXPORTED = ("users", "sessions", "login_failures")
# The user is the owner of the file. How a file is stored only means something inside the app.
LEFT_OUT = {"user_id", "stored_name", "key"}


def download(content: str, media_type: str, filename: str) -> Response:
    return Response(
        content,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def car_name(car: Car) -> str:
    return " ".join(str(part) for part in (car.year, car.make, car.model, car.trim) if part)


def in_year(year: int) -> tuple[dt.date, dt.date]:
    return dt.date(year, 1, 1), dt.date(year, 12, 31)


def sold_in(db: Session, user_id: int, year: int) -> list[Car]:
    first, last = in_year(year)
    return list(
        db.scalars(
            select(Car)
            .where(Car.owned_by(user_id), Car.stage == Stage.SOLD)
            .where(Car.sale_date >= first, Car.sale_date <= last)
            .order_by(Car.sale_date, Car.id)
        )
    )


def sale_amounts(car: Car, result: CarResults) -> list[int]:
    """The sale price, the cost groups, the total cost and the profit, in cents."""
    # The database makes sure a sold car has its sale price, so it has a profit.
    assert car.sale_price_cents is not None and result.profit_cents is not None
    return [
        car.sale_price_cents,
        *(result.cost_by_group[group] for group in COST_COLUMNS),
        result.total_cost_cents,
        result.profit_cents,
    ]


@router.get("/cars.csv")
def export_cars(session: CurrentSession, db: Db, year: Year = None) -> Response:
    """The cars sold in a year, with their costs by group and profit, and a last row of totals."""
    year = year or dates.today().year
    cars = sold_in(db, session.user_id, year)
    figures = results_of_cars(db, cars, dates.today())
    rows: list[list[Cell]] = []
    totals = [0] * (len(CARS_HEADER) - 5)
    for car in cars:
        result = figures[car.id]
        amounts = sale_amounts(car, result)
        totals = [total + cents for total, cents in zip(totals, amounts, strict=True)]
        rows.append(
            [
                car.sale_date,
                car_name(car),
                car.vin,
                car.purchase_date,
                result.days_held,
                *map(dollars, amounts),
            ]
        )
    rows.append(["Total", None, None, None, None, *map(dollars, totals)])
    return download(csv_text(CARS_HEADER, rows), "text/csv", f"cars-sold-{year}.csv")


@router.get("/overhead.csv")
def export_overhead(session: CurrentSession, db: Db, year: Year = None) -> Response:
    """What was paid in a year up to today, the oldest first, and a last row with the total."""
    year = year or dates.today().year
    found = year_payments(db, session.user_id, year)
    rows: list[list[Cell]] = [
        [
            payment.date,
            payment.category,
            row.description,
            row.vendor,
            row.repeat,
            dollars(payment.amount_cents),
        ]
        for row, payment in found
    ]
    total = sum(payment.amount_cents for _, payment in found)
    rows.append(["Total", None, None, None, None, dollars(total)])
    return download(csv_text(OVERHEAD_HEADER, rows), "text/csv", f"overhead-{year}.csv")


@dataclass(frozen=True)
class Transaction:
    date: dt.date
    kind: str
    category: str | None
    cars: list[Car]
    description: str | None
    paid_to_or_by: str | None
    in_cents: int | None = None
    out_cents: int | None = None

    def row(self) -> list[Cell]:
        return [
            self.date,
            self.kind,
            self.category,
            "; ".join(car_name(car) for car in self.cars) or None,
            "; ".join(car.vin for car in self.cars if car.vin) or None,
            self.description,
            self.paid_to_or_by,
            None if self.in_cents is None else dollars(self.in_cents),
            None if self.out_cents is None else dollars(self.out_cents),
        ]


def transactions(db: Session, user_id: int, year: int) -> list[Transaction]:
    """Every amount paid or received in the year, the oldest first. Overhead only up to today."""
    first, last = in_year(year)

    def dated(day: dt.date | None) -> bool:
        return day is not None and first <= day <= last

    cars = {
        car.id: car
        for car in db.scalars(
            select(Car)
            .where(Car.owned_by(user_id))
            .options(selectinload(Car.expenses))
            .order_by(Car.id)
        )
    }
    loans = db.scalars(
        select(Loan)
        .where(Loan.owned_by(user_id))
        .options(selectinload(Loan.shares), selectinload(Loan.payments))
        .order_by(Loan.id)
    )

    found = []
    for car in cars.values():
        if car.stage in PURCHASED_STAGES and dated(car.purchase_date):
            found.append(
                Transaction(
                    car.purchase_date,
                    "Purchase",
                    None,
                    [car],
                    None,
                    car.auction_source,
                    out_cents=car.purchase_price_cents,
                )
            )
        if car.stage == Stage.SOLD and dated(car.sale_date):
            found.append(
                Transaction(
                    car.sale_date,
                    "Sale",
                    None,
                    [car],
                    None,
                    car.buyer_name,
                    in_cents=car.sale_price_cents,
                )
            )
        for expense in car.expenses:
            if dated(expense.date):
                found.append(
                    Transaction(
                        expense.date,
                        "Refund" if expense.is_refund else "Expense",
                        expense.category,
                        [car],
                        expense.description,
                        expense.vendor,
                        in_cents=expense.amount_cents if expense.is_refund else None,
                        out_cents=None if expense.is_refund else expense.amount_cents,
                    )
                )
    for loan in loans:
        loan_cars = [cars[share.car_id] for share in loan.shares]
        if dated(loan.start_date):
            found.append(
                Transaction(
                    loan.start_date,
                    "Loan received",
                    None,
                    loan_cars,
                    loan.notes,
                    loan.lender,
                    in_cents=loan.principal_cents,
                )
            )
            if loan.fees_cents:
                found.append(
                    Transaction(
                        loan.start_date,
                        "Lender fees",
                        None,
                        loan_cars,
                        None,
                        loan.lender,
                        out_cents=loan.fees_cents,
                    )
                )
        for payment in loan.payments:
            if dated(payment.date):
                found.append(
                    Transaction(
                        payment.date,
                        "Loan payment",
                        None,
                        loan_cars if payment.car_id is None else [cars[payment.car_id]],
                        payment.notes,
                        loan.lender,
                        out_cents=payment.amount_cents,
                    )
                )
    for row, payment in year_payments(db, user_id, year):
        found.append(
            Transaction(
                payment.date,
                "Overhead",
                payment.category,
                [],
                row.description,
                row.vendor,
                out_cents=payment.amount_cents,
            )
        )
    # Stable, so on the same day the order above is kept.
    found.sort(key=lambda transaction: transaction.date)
    return found


@router.get("/transactions.csv")
def export_transactions(session: CurrentSession, db: Db, year: Year = None) -> Response:
    """Every amount paid or received in a year: purchases, sales, expenses, refunds, loans and
    overhead, the oldest first."""
    year = year or dates.today().year
    rows = [transaction.row() for transaction in transactions(db, session.user_id, year)]
    return download(csv_text(TRANSACTIONS_HEADER, rows), "text/csv", f"transactions-{year}.csv")


def rows_of(db: Session, model: Any, user_id: int) -> list[dict[str, Any]]:
    """Every column of the user's rows but LEFT_OUT, oldest first."""
    mapper = inspect(model)
    keys = [column.key for column in mapper.column_attrs if column.key not in LEFT_OUT]
    return [
        {key: getattr(row, key) for key in keys}
        for row in db.scalars(
            select(model).where(model.owned_by(user_id)).order_by(*mapper.primary_key)
        )
    ]


@router.get("/data.json")
def export_data(session: CurrentSession, db: Db) -> Response:
    """All of the user's data, one list of rows for each table, to take it elsewhere."""
    user = db.get_one(User, session.user_id)
    data: dict[str, Any] = {
        "exported_at": dt.datetime.now(dt.UTC),
        "user": {"email": user.email, "created_at": user.created_at},
    }
    for model in EXPORTED:
        data[model.__tablename__] = rows_of(db, model, user.id)
    content = json.dumps(jsonable_encoder(data), indent=2, ensure_ascii=False)
    filename = f"car-flip-tracker-{dates.today().isoformat()}.json"
    return download(content, "application/json", filename)
