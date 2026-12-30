from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.dates import today
from app.models import Expense, ExpenseCategory, Stage, User
from tests.conftest import PASSWORD
from tests.factories import make_car, make_expense, make_user

PARTS = {"date": "2026-03-10", "category": "parts", "amount_cents": 23_450}


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


def add(client: TestClient, car_id: int, **fields: Any) -> dict[str, Any]:
    response = client.post(f"/api/cars/{car_id}/expenses", json=PARTS | fields)
    assert response.status_code == 201, response.json()
    return response.json()


def field_errors(response: Any) -> dict[str, str]:
    assert response.status_code == 422
    return {
        ".".join(map(str, error["loc"][1:])): error["msg"].removeprefix("Value error, ")
        for error in response.json()["detail"]
    }


# Adding


def test_add_an_expense(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    expense = add(client, car.id, description=" Front bumper ", vendor="  ")

    assert expense == expense | {
        "car_id": car.id,
        "date": "2026-03-10",
        "category": "parts",
        "description": "Front bumper",
        "vendor": None,
        "amount_cents": 23_450,
        "is_refund": False,
    }


def test_the_date_is_today_when_left_out(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    response = client.post(
        f"/api/cars/{car.id}/expenses", json={"category": "shipping", "amount_cents": 60_000}
    )

    assert response.json()["date"] == today().isoformat()


def test_add_a_refund(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)

    refund = add(client, car.id, description="Sold the old wheels", is_refund=True)

    assert (refund["is_refund"], refund["amount_cents"]) == (True, 23_450)


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_cars_not_bought_take_no_expenses(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    response = client.post(f"/api/cars/{car.id}/expenses", json=PARTS)

    assert response.status_code == 409
    assert response.json() == {
        "detail": f"A car in {stage} has no expenses, because it was not bought."
        " Its costs are overhead."
    }
    assert db.scalar(select(func.count()).select_from(Expense)) == 0


@pytest.mark.parametrize(
    "stage", [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED, Stage.SOLD]
)
def test_bought_and_sold_cars_take_expenses(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    assert add(client, car.id)["car_id"] == car.id


@pytest.mark.parametrize("category", list(ExpenseCategory))
def test_every_category_is_accepted(
    client: TestClient, owner: User, db: Session, category: ExpenseCategory
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    assert add(client, car.id, category=category)["category"] == category


@pytest.mark.parametrize(
    ("fields", "field"),
    [
        ({"category": "snacks"}, "category"),
        ({"category": None}, "category"),
        ({"amount_cents": -1}, "amount_cents"),
        ({"amount_cents": 2**31}, "amount_cents"),
        ({"amount_cents": 12.5}, "amount_cents"),
        ({"amount_cents": None}, "amount_cents"),
        ({"date": "yesterday"}, "date"),
        ({"is_refund": "maybe"}, "is_refund"),
        ({"car_id": 1}, "car_id"),
    ],
)
def test_invalid_expenses_are_refused(
    client: TestClient, owner: User, db: Session, fields: dict[str, Any], field: str
) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    response = client.post(f"/api/cars/{car.id}/expenses", json=PARTS | fields)

    assert list(field_errors(response)) == [field]
    assert db.scalar(select(func.count()).select_from(Expense)) == 0


def test_missing_fields_are_refused(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    response = client.post(f"/api/cars/{car.id}/expenses", json={})

    assert field_errors(response) == {
        "category": "Field required",
        "amount_cents": "Field required",
    }


# Listing and totals


def test_list_has_totals_with_refunds(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    bumper = add(client, car.id, date="2026-03-10", amount_cents=23_450)
    lights = add(client, car.id, date="2026-03-12", amount_cents=10_000)
    returned = add(client, car.id, date="2026-03-14", amount_cents=5_000, is_refund=True)
    shipping = add(client, car.id, date="2026-03-04", category="shipping", amount_cents=60_000)
    wheels = add(
        client, car.id, date="2026-03-20", category="other", amount_cents=2_000, is_refund=True
    )
    make_expense(db, make_car(db, owner, Stage.REPAIR), amount_cents=99_999)

    listed = client.get(f"/api/cars/{car.id}/expenses").json()

    # Newest first.
    assert [e["id"] for e in listed["expenses"]] == [
        wheels["id"],
        returned["id"],
        lights["id"],
        bumper["id"],
        shipping["id"],
    ]
    # Parts: 234.50 + 100.00 - 50.00 returned = 284.50. Shipping: 600.00.
    # Other: only the 20.00 refund for the old wheels, so -20.00.
    assert listed["categories"] == [
        {"category": "shipping", "total_cents": 60_000},
        {"category": "parts", "total_cents": 28_450},
        {"category": "other", "total_cents": -2_000},
    ]
    # Spent: 234.50 + 100.00 + 600.00 = 934.50. Refunded: 50.00 + 20.00 = 70.00.
    # Total: 934.50 - 70.00 = 864.50, which is also 284.50 + 600.00 - 20.00.
    assert (listed["spent_cents"], listed["refunded_cents"], listed["total_cents"]) == (
        93_450,
        7_000,
        86_450,
    )


def test_a_car_without_expenses_totals_zero(client: TestClient, owner: User, db: Session) -> None:
    for stage in [Stage.BIDDING, Stage.BOUGHT]:
        car = make_car(db, owner, stage)

        assert client.get(f"/api/cars/{car.id}/expenses").json() == {
            "expenses": [],
            "categories": [],
            "spent_cents": 0,
            "refunded_cents": 0,
            "total_cents": 0,
        }


def test_same_day_expenses_list_the_latest_added_first(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    first = add(client, car.id)
    second = add(client, car.id)

    listed = client.get(f"/api/cars/{car.id}/expenses").json()["expenses"]

    assert [e["id"] for e in listed] == [second["id"], first["id"]]


# Editing and deleting


def test_edit_changes_only_the_fields_sent(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    expense = add(client, car.id, vendor="AutoZone", description="Bumper")

    response = client.patch(
        f"/api/expenses/{expense['id']}",
        json={"amount_cents": 21_000, "vendor": None, "is_refund": True},
    )

    assert response.status_code == 200
    edited = response.json()
    assert (edited["amount_cents"], edited["vendor"], edited["is_refund"]) == (21_000, None, True)
    assert (edited["description"], edited["category"], edited["date"]) == (
        "Bumper",
        "parts",
        "2026-03-10",
    )
    assert client.get(f"/api/cars/{car.id}/expenses").json()["total_cents"] == -21_000


def test_edit_an_expense_of_a_sold_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD)
    expense = make_expense(db, car)

    response = client.patch(f"/api/expenses/{expense.id}", json={"category": "labor"})

    assert response.json()["category"] == "labor"


@pytest.mark.parametrize(
    ("fields", "errors"),
    [
        ({"amount_cents": None}, {"amount_cents": "Required"}),
        ({"date": None, "category": None}, {"date": "Required", "category": "Required"}),
        ({"is_refund": None}, {"is_refund": "Required"}),
        ({"amount_cents": -5}, {"amount_cents": "Input should be greater than or equal to 0"}),
        ({"car_id": 1}, {"car_id": "Extra inputs are not permitted"}),
    ],
)
def test_invalid_edits_are_refused(
    client: TestClient, owner: User, db: Session, fields: dict[str, Any], errors: dict[str, str]
) -> None:
    expense = make_expense(db, make_car(db, owner, Stage.REPAIR))

    assert field_errors(client.patch(f"/api/expenses/{expense.id}", json=fields)) == errors
    db.refresh(expense)
    assert expense.amount_cents == 23_450


def test_delete_an_expense(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    gone = make_expense(db, car)
    kept = make_expense(db, car)

    assert client.delete(f"/api/expenses/{gone.id}").status_code == 204

    assert [e["id"] for e in client.get(f"/api/cars/{car.id}/expenses").json()["expenses"]] == [
        kept.id
    ]
    assert client.delete(f"/api/expenses/{gone.id}").status_code == 404


# Suggestions


def test_suggestions_are_the_users_own_most_recent_first(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    old = make_expense(db, car, vendor="AutoZone", description="Front bumper")
    make_expense(db, car, vendor="Copart", description=None, category="auction_fees")
    make_expense(db, car, vendor=None, description="Oil change")
    db.execute(update(Expense).where(Expense.id == old.id).values(updated_at=func.now()))
    db.commit()
    make_expense(db, make_car(db, make_user(db), Stage.REPAIR), vendor="Secret", description="X")

    response = client.get("/api/expenses/suggestions")

    assert response.status_code == 200
    assert response.json() == {
        "vendors": ["AutoZone", "Copart"],
        "descriptions": ["Front bumper", "Oil change"],
    }


def test_suggestions_list_each_text_once(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    add(client, car.id, vendor="AutoZone", description="Brake pads")
    add(client, car.id, vendor="RockAuto", description="Brake pads")
    add(client, car.id, vendor="AutoZone", description="Wipers")

    assert client.get("/api/expenses/suggestions").json() == {
        "vendors": ["AutoZone", "RockAuto"],
        "descriptions": ["Wipers", "Brake pads"],
    }


# Other users


def test_another_users_expenses_are_out_of_reach(
    client: TestClient, owner: User, db: Session
) -> None:
    their_car = make_car(db, make_user(db), Stage.REPAIR)
    theirs = make_expense(db, their_car)

    assert client.get(f"/api/cars/{their_car.id}/expenses").status_code == 404
    assert client.post(f"/api/cars/{their_car.id}/expenses", json=PARTS).status_code == 404
    assert client.patch(f"/api/expenses/{theirs.id}", json={"amount_cents": 1}).status_code == 404
    assert client.delete(f"/api/expenses/{theirs.id}").status_code == 404
    assert client.get("/api/expenses/suggestions").json() == {"vendors": [], "descriptions": []}

    db.refresh(theirs)
    assert theirs.amount_cents == 23_450
    assert len(their_car.expenses) == 1


def test_expenses_need_a_login(client: TestClient, db: Session) -> None:
    expense = make_expense(db, make_car(db, make_user(db), Stage.REPAIR))

    assert client.get(f"/api/cars/{expense.car_id}/expenses").status_code == 401
    assert client.post(f"/api/cars/{expense.car_id}/expenses", json=PARTS).status_code == 401
    assert client.patch(f"/api/expenses/{expense.id}", json={}).status_code == 401
    assert client.delete(f"/api/expenses/{expense.id}").status_code == 401
    assert client.get("/api/expenses/suggestions").status_code == 401
