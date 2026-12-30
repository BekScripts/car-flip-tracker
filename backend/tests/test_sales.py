from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.dates import today
from app.models import Car, Expense, Stage, User
from tests.conftest import PASSWORD
from tests.factories import PURCHASE_DATE, SALE_DATE, make_car, make_expense, make_user

VIN = "1HGCM82633A004352"
SALE = {"sale_price_cents": 1_250_000, "sale_date": "2026-05-15"}


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


def field_errors(response: Any) -> dict[str, str]:
    assert response.status_code == 422
    return {
        ".".join(map(str, error["loc"][1:])): error["msg"].removeprefix("Value error, ")
        for error in response.json()["detail"]
    }


def sell(client: TestClient, car: Car, **fields: Any) -> dict[str, Any]:
    response = client.post(f"/api/cars/{car.id}/sale", json=SALE | fields)
    assert response.status_code == 200, response.json()
    return response.json()


def history(car: dict[str, Any]) -> list[tuple[str, str]]:
    return [(change["stage"], change["date"]) for change in car["stage_changes"]]


def results(client: TestClient, car: Car) -> dict[str, Any]:
    response = client.get(f"/api/cars/{car.id}/results")
    assert response.status_code == 200, response.json()
    return response.json()


# Recording a sale


def test_record_a_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)

    sold = sell(client, car, buyer_name=" Maria Lopez ", selling_fees_cents=15_000)

    assert sold["stage"] == "sold"
    assert (sold["sale_price_cents"], sold["sale_date"], sold["buyer_name"]) == (
        1_250_000,
        "2026-05-15",
        "Maria Lopez",
    )
    assert history(sold) == [("listed", PURCHASE_DATE.isoformat()), ("sold", "2026-05-15")]
    fees = db.scalars(select(Expense).where(Expense.car_id == car.id)).one()
    assert (fees.category, fees.amount_cents, fees.date, fees.is_refund) == (
        "selling_fees",
        15_000,
        SALE_DATE,
        False,
    )


def test_the_sale_date_is_today_when_left_out(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)

    response = client.post(f"/api/cars/{car.id}/sale", json={"sale_price_cents": 900_000})

    assert response.json()["sale_date"] == today().isoformat()
    # No fees, no expense.
    assert db.scalars(select(Expense)).all() == []


@pytest.mark.parametrize("stage", [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR])
def test_a_car_can_be_sold_before_it_is_listed(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    assert sell(client, car)["stage"] == "sold"


@pytest.mark.parametrize(
    ("stage", "message"),
    [
        (Stage.BIDDING, "A car in bidding cannot be sold, because it was not bought."),
        (Stage.LOST, "A car in lost cannot be sold, because it was not bought."),
        (Stage.SOLD, "The car is already sold. Edit the sale."),
    ],
)
def test_refused_sales_say_why(
    client: TestClient, owner: User, db: Session, stage: Stage, message: str
) -> None:
    car = make_car(db, owner, stage)

    response = client.post(f"/api/cars/{car.id}/sale", json=SALE)

    assert response.status_code == 409
    assert response.json() == {"detail": message}


@pytest.mark.parametrize(
    ("body", "errors"),
    [
        ({"sale_date": "2026-05-15"}, {"sale_price_cents": "Field required"}),
        (
            SALE | {"sale_price_cents": -1},
            {"sale_price_cents": "Input should be greater than or equal to 0"},
        ),
        (
            SALE | {"selling_fees_cents": -1},
            {"selling_fees_cents": "Input should be greater than or equal to 0"},
        ),
        (SALE | {"sale_date": "2026-03-02"}, {"sale_date": "Cannot be before the purchase date"}),
        (SALE | {"stage": "sold"}, {"stage": "Extra inputs are not permitted"}),
    ],
)
def test_invalid_sales_are_refused(
    client: TestClient, owner: User, db: Session, body: dict[str, Any], errors: dict[str, str]
) -> None:
    car = make_car(db, owner, Stage.LISTED)

    response = client.post(f"/api/cars/{car.id}/sale", json={"selling_fees_cents": 1} | body)

    assert field_errors(response) == errors
    db.refresh(car)
    assert car.stage == Stage.LISTED
    assert db.scalars(select(Expense)).all() == []


# Editing a sale


def test_edit_a_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    sell(client, car, buyer_name="Maria Lopez")

    response = client.patch(
        f"/api/cars/{car.id}/sale", json={"sale_price_cents": 1_200_000, "sale_date": "2026-05-20"}
    )

    assert response.status_code == 200
    edited = response.json()
    assert (edited["sale_price_cents"], edited["sale_date"], edited["buyer_name"]) == (
        1_200_000,
        "2026-05-20",
        "Maria Lopez",
    )
    # The move to sold keeps the sale date.
    assert history(edited)[-1] == ("sold", "2026-05-20")
    assert edited["stage_date"] == "2026-05-20"


def test_edit_only_the_buyer(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD)

    response = client.patch(f"/api/cars/{car.id}/sale", json={"buyer_name": "Sam Lee"})

    assert response.json()["buyer_name"] == "Sam Lee"
    assert response.json()["sale_date"] == SALE_DATE.isoformat()


@pytest.mark.parametrize(
    ("body", "errors"),
    [
        ({"sale_price_cents": None}, {"sale_price_cents": "Required"}),
        ({"sale_date": None}, {"sale_date": "Required"}),
        ({"sale_date": "2026-03-02"}, {"sale_date": "Cannot be before the purchase date"}),
        ({"selling_fees_cents": 1}, {"selling_fees_cents": "Extra inputs are not permitted"}),
    ],
)
def test_invalid_sale_edits_are_refused(
    client: TestClient, owner: User, db: Session, body: dict[str, Any], errors: dict[str, str]
) -> None:
    car = make_car(db, owner, Stage.SOLD)

    assert field_errors(client.patch(f"/api/cars/{car.id}/sale", json=body)) == errors


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LISTED])
def test_only_a_sold_car_has_a_sale_to_edit_or_undo(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    for response in [
        client.patch(f"/api/cars/{car.id}/sale", json={"buyer_name": "Sam Lee"}),
        client.delete(f"/api/cars/{car.id}/sale"),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": "The car is not sold."}


# Undoing a sale


def test_undo_a_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED, listed_date=PURCHASE_DATE)
    sell(client, car, buyer_name="Maria Lopez", selling_fees_cents=15_000)

    response = client.delete(f"/api/cars/{car.id}/sale")

    assert response.status_code == 200
    undone = response.json()
    assert undone["stage"] == "listed"
    assert (undone["sale_price_cents"], undone["sale_date"], undone["buyer_name"]) == (None,) * 3
    assert undone["listed_date"] == PURCHASE_DATE.isoformat()
    # Every stage change is kept.
    assert history(undone) == [
        ("listed", PURCHASE_DATE.isoformat()),
        ("sold", "2026-05-15"),
        ("listed", today().isoformat()),
    ]
    # Fees may still be owed, so they stay until deleted.
    assert len(db.scalars(select(Expense)).all()) == 1


def test_undo_a_sale_of_a_car_never_listed(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    sell(client, car)

    undone = client.delete(f"/api/cars/{car.id}/sale").json()

    assert (undone["stage"], undone["listed_date"]) == ("listed", today().isoformat())


def test_undo_with_the_vin_in_use_again_is_refused(
    client: TestClient, owner: User, db: Session
) -> None:
    sold = make_car(db, owner, Stage.SOLD, vin=VIN)
    # The same car, bought again after it was sold.
    make_car(db, owner, Stage.REPAIR, vin=VIN)

    response = client.delete(f"/api/cars/{sold.id}/sale")

    assert response.status_code == 409
    assert response.json() == {
        "detail": "Another car that is not sold or lost has this VIN, so this sale cannot be"
        " undone. Sell, delete or change the VIN of the other car first."
    }
    db.refresh(sold)
    assert (sold.stage, sold.sale_date, len(sold.stage_changes)) == (Stage.SOLD, SALE_DATE, 1)


# Results


def test_results_of_a_sold_car(client: TestClient, owner: User, db: Session) -> None:
    # Bought for $8,500.00 on March 3 and sold for $12,500.00 on May 15, with $650.00 of auction
    # fees, $234.50 of parts and $50.00 back for an old part, and $150.00 of selling fees.
    #   Total cost: 8,500.00 + 650.00 + 234.50 - 50.00 + 150.00 = $9,484.50
    #   Profit:     12,500.00 - 9,484.50 = $3,015.50
    #   Return:     3,015.50 / 9,484.50 = 31.794...%, shown as 3179 basis points
    car = make_car(db, owner, Stage.LISTED)
    make_expense(db, car, category="auction_fees", amount_cents=65_000)
    make_expense(db, car, category="parts", amount_cents=23_450)
    make_expense(db, car, category="parts", amount_cents=5_000, is_refund=True)
    sell(client, car, selling_fees_cents=15_000)

    assert results(client, car) == {
        "total_cost_cents": 948_450,
        "cost_groups": [
            {"group": "purchase", "total_cents": 850_000},
            {"group": "auction_fees", "total_cents": 65_000},
            {"group": "shipping", "total_cents": 0},
            {"group": "repairs", "total_cents": 18_450},
            {"group": "selling", "total_cents": 15_000},
            {"group": "other", "total_cents": 0},
            {"group": "loan", "total_cents": 0},
        ],
        "break_even_cents": 948_450,
        "days_held": 73,
        "profit_cents": 301_550,
        "return_basis_points": 3179,
        "money_tied_up_cents": None,
    }


def test_results_of_a_loss_round_half_up(client: TestClient, owner: User, db: Session) -> None:
    # Bought for $8,500.00 and sold for $8,075.00.
    #   Profit: 8,075.00 - 8,500.00 = -$425.00
    #   Return: -425.00 / 8,500.00 = -5%, exactly -500 basis points
    # Bought for $8,000.00 and sold for $8,001.00.
    #   Return: 1.00 / 8,000.00 = 1.25 basis points, rounded to 1
    loss = make_car(db, owner, Stage.SOLD, sale_price_cents=807_500)
    small = make_car(db, owner, Stage.SOLD, purchase_price_cents=800_000, sale_price_cents=800_100)

    assert (
        results(client, loss)["profit_cents"],
        results(client, loss)["return_basis_points"],
    ) == (
        -42_500,
        -500,
    )
    assert results(client, small)["return_basis_points"] == 1


def test_results_of_an_unsold_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    make_expense(db, car, category="parts", amount_cents=23_450)

    figures = results(client, car)

    assert figures["total_cost_cents"] == figures["break_even_cents"] == 873_450
    assert figures["money_tied_up_cents"] == 873_450
    assert figures["days_held"] == (today() - PURCHASE_DATE).days
    assert (figures["profit_cents"], figures["return_basis_points"]) == (None, None)


def test_results_follow_an_undone_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    sell(client, car)
    client.delete(f"/api/cars/{car.id}/sale")

    figures = results(client, car)

    assert (figures["profit_cents"], figures["money_tied_up_cents"]) == (None, 850_000)


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_cars_not_bought_have_no_results(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    response = client.get(f"/api/cars/{car.id}/results")

    assert response.status_code == 409
    assert response.json() == {
        "detail": f"A car in {stage} has no costs or results, because it was not bought."
    }


# Other users


def test_another_users_sales_and_results_are_out_of_reach(
    client: TestClient, owner: User, db: Session
) -> None:
    sold = make_car(db, make_user(db), Stage.SOLD)
    listed = make_car(db, make_user(db), Stage.LISTED)

    assert client.post(f"/api/cars/{listed.id}/sale", json=SALE).status_code == 404
    assert client.patch(f"/api/cars/{sold.id}/sale", json={"buyer_name": "Me"}).status_code == 404
    assert client.delete(f"/api/cars/{sold.id}/sale").status_code == 404
    assert client.get(f"/api/cars/{sold.id}/results").status_code == 404

    db.refresh(sold)
    db.refresh(listed)
    assert (sold.stage, sold.buyer_name, listed.stage) == (Stage.SOLD, None, Stage.LISTED)


def test_sales_and_results_need_a_login(client: TestClient, db: Session) -> None:
    car = make_car(db, make_user(db), Stage.SOLD)

    assert client.post(f"/api/cars/{car.id}/sale", json=SALE).status_code == 401
    assert client.patch(f"/api/cars/{car.id}/sale", json={"buyer_name": "Me"}).status_code == 401
    assert client.delete(f"/api/cars/{car.id}/sale").status_code == 401
    assert client.get(f"/api/cars/{car.id}/results").status_code == 401
