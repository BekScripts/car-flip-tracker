import datetime as dt
from itertools import product
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.cars import WORKING_STAGES
from app.dates import today
from app.models import PURCHASED_STAGES, Car, Expense, LoanShare, Stage, StageChange, User
from tests.conftest import field_errors
from tests.factories import (
    PURCHASE_DATE,
    SALE_DATE,
    make_car,
    make_expense,
    make_loan,
    make_user,
)

VIN = "1HGCM82633A004352"
MOVE_DATE = dt.date(2026, 4, 1)


def add(client: TestClient, **fields: Any) -> dict[str, Any]:
    response = client.post(
        "/api/cars", json={"year": 2018, "make": "Toyota", "model": "Camry"} | fields
    )
    assert response.status_code == 201, response.json()
    return response.json()


def listed_ids(client: TestClient, **params: Any) -> list[int]:
    response = client.get("/api/cars", params=params)
    assert response.status_code == 200
    return [car["id"] for car in response.json()]


# Adding


@pytest.mark.parametrize("stage", Stage)
def test_a_car_in_any_stage_can_have_a_pickup_deadline(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)
    path = f"/api/cars/{car.id}"
    assert client.get(path).json()["pickup_deadline"] is None

    for deadline in ["2026-03-06", None]:
        changed = client.patch(path, json={"pickup_deadline": deadline})
        assert changed.status_code == 200
        assert changed.json()["pickup_deadline"] == deadline
        assert client.get(path).json() == changed.json()
        assert client.get("/api/cars").json()[0]["pickup_deadline"] == deadline
    assert add(client, pickup_deadline="2026-03-07")["pickup_deadline"] == "2026-03-07"


def test_add_a_car_in_bidding(client: TestClient, owner: User) -> None:
    car = add(client, auction_date="2026-03-02", max_bid_cents=600_000, lot_number=" 4512 ")

    assert car["stage"] == "bidding"
    assert car["stage_date"] == today().isoformat()
    assert car["stage_changes"] == [
        {"id": car["stage_changes"][0]["id"], "stage": "bidding", "date": today().isoformat()}
    ]
    assert car["max_bid_cents"] == 600_000
    assert car["lot_number"] == "4512"
    assert car["trim"] is None
    assert client.get(f"/api/cars/{car['id']}").json() == car


@pytest.mark.parametrize(
    ("stage", "stage_date"),
    [
        (Stage.BOUGHT, PURCHASE_DATE),
        (Stage.SHIPPING, None),
        (Stage.REPAIR, None),
        (Stage.LISTED, dt.date(2026, 4, 20)),
        (Stage.SOLD, SALE_DATE),
    ],
)
def test_add_a_car_in_a_later_stage(
    client: TestClient, owner: User, stage: Stage, stage_date: dt.date | None
) -> None:
    fields: dict[str, Any] = {
        "stage": stage,
        "purchase_price_cents": 850_000,
        "purchase_date": PURCHASE_DATE.isoformat(),
        "listed_date": "2026-04-20",
    }
    if stage == Stage.SOLD:
        fields |= {"sale_price_cents": 1_250_000, "sale_date": SALE_DATE.isoformat()}

    car = add(client, **fields)

    assert car["stage"] == stage
    assert car["purchase_price_cents"] == 850_000
    # The stage's own date when it has one, or else the day the car was added.
    assert car["stage_date"] == (stage_date or today()).isoformat()
    assert [change["stage"] for change in car["stage_changes"]] == [stage]


def test_a_car_cannot_be_added_as_lost(client: TestClient, owner: User) -> None:
    response = client.post(
        "/api/cars", json={"year": 2018, "make": "Toyota", "model": "Camry", "stage": "lost"}
    )

    assert field_errors(response) == {"stage": "A car cannot be added as lost"}


@pytest.mark.parametrize("stage", WORKING_STAGES)
def test_a_bought_car_needs_its_purchase(client: TestClient, owner: User, stage: Stage) -> None:
    response = client.post(
        "/api/cars", json={"year": 2018, "make": "Toyota", "model": "Camry", "stage": stage}
    )

    assert field_errors(response) == {
        "purchase_price_cents": f"Required for a car in {stage}",
        "purchase_date": f"Required for a car in {stage}",
    }


def test_a_sold_car_needs_its_sale(client: TestClient, owner: User) -> None:
    response = client.post(
        "/api/cars",
        json={
            "year": 2018,
            "make": "Toyota",
            "model": "Camry",
            "stage": "sold",
            "purchase_price_cents": 850_000,
            "purchase_date": "2026-03-03",
            "sale_date": "2026-03-01",
        },
    )

    assert field_errors(response) == {
        "sale_price_cents": "Required for a car in sold",
        "sale_date": "Cannot be before the purchase date",
    }


def test_a_car_in_bidding_has_no_purchase_or_sale(client: TestClient, owner: User) -> None:
    response = client.post(
        "/api/cars",
        json={
            "year": 2018,
            "make": "Toyota",
            "model": "Camry",
            "purchase_price_cents": 850_000,
            "sale_date": "2026-05-15",
            "buyer_name": "Sam",
        },
    )

    assert field_errors(response) == {
        "purchase_price_cents": "Not allowed for a car in bidding",
        "sale_date": "Not allowed for a car in bidding",
        "buyer_name": "Not allowed for a car in bidding",
    }


@pytest.mark.parametrize(
    ("fields", "field"),
    [
        ({"make": "  "}, "make"),
        ({"model": ""}, "model"),
        ({"year": 1899}, "year"),
        ({"year": today().year + 2}, "year"),
        ({"year": "old"}, "year"),
        ({"vin": "1HGCM82633A00435O"}, "vin"),
        ({"vin": "123"}, "vin"),
        ({"mileage": -1}, "mileage"),
        ({"max_bid_cents": -1}, "max_bid_cents"),
        ({"max_bid_cents": 2**31}, "max_bid_cents"),
        ({"max_bid_cents": 12.5}, "max_bid_cents"),
        ({"title_type": "flood"}, "title_type"),
        ({"auction_date": "March 2"}, "auction_date"),
        ({"color": "Red", "owner": "me"}, "owner"),
    ],
)
def test_invalid_fields_are_refused(
    client: TestClient, owner: User, fields: dict[str, Any], field: str
) -> None:
    response = client.post(
        "/api/cars", json={"year": 2018, "make": "Toyota", "model": "Camry"} | fields
    )

    assert list(field_errors(response)) == [field]
    assert client.get("/api/cars").json() == []


def test_year_messages_say_what_is_allowed(client: TestClient, owner: User) -> None:
    response = client.post("/api/cars", json={"year": 1899, "make": "Ford", "model": "T"})

    assert field_errors(response) == {"year": f"Must be from 1900 to {today().year + 1}"}


def test_next_years_models_and_old_vins_are_accepted(client: TestClient, owner: User) -> None:
    car = add(client, year=today().year + 1, vin="  ab12345  ")

    assert car["vin"] == "AB12345"


def test_vin_is_stored_in_capitals_without_spaces(client: TestClient, owner: User) -> None:
    assert add(client, vin=" 1hgcm 8263 3a004352\t")["vin"] == VIN
    assert add(client, make="Honda", vin="   ")["vin"] is None


def test_vin_in_use_by_a_car_in_progress_is_refused(
    client: TestClient, owner: User, db: Session
) -> None:
    add(client, vin=VIN)

    response = client.post(
        "/api/cars", json={"year": 2018, "make": "Toyota", "model": "Camry", "vin": VIN.lower()}
    )

    assert response.status_code == 409
    assert response.json() == {"detail": "Another car that is not sold or lost has this VIN."}
    assert db.scalar(select(func.count()).select_from(Car)) == 1


def test_vin_of_a_sold_or_lost_car_can_be_used_again(
    client: TestClient, owner: User, db: Session
) -> None:
    make_car(db, owner, Stage.SOLD, vin=VIN)
    make_car(db, owner, Stage.LOST, vin=VIN)
    make_car(db, make_user(db), Stage.REPAIR, vin=VIN)

    assert add(client, vin=VIN)["vin"] == VIN


# Reading and listing


def test_list_shows_the_newest_activity_first(client: TestClient, owner: User, db: Session) -> None:
    first = make_car(db, owner)
    second = make_car(db, owner)
    third = make_car(db, owner)
    assert listed_ids(client) == [third.id, second.id, first.id]

    client.patch(f"/api/cars/{first.id}", json={"damage_notes": "Dent in the door"})
    assert listed_ids(client) == [first.id, third.id, second.id]

    fourth = make_car(db, owner, Stage.REPAIR)
    make_expense(db, fourth)
    make_expense(db, second)
    assert listed_ids(client) == [second.id, fourth.id, first.id, third.id]


def test_list_has_the_stage_date_but_not_the_history(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    client.post(f"/api/cars/{car.id}/stage", json={"stage": "shipping", "date": "2026-03-05"})

    [listed] = client.get("/api/cars").json()

    assert listed["stage"] == "shipping"
    assert listed["stage_date"] == "2026-03-05"
    assert "stage_changes" not in listed


def test_list_filters_by_stage(client: TestClient, owner: User, db: Session) -> None:
    bidding = make_car(db, owner)
    repair = make_car(db, owner, Stage.REPAIR)
    listed = make_car(db, owner, Stage.LISTED)

    assert listed_ids(client, stage="repair") == [repair.id]
    assert listed_ids(client, stage=["bidding", "listed"]) == [listed.id, bidding.id]
    assert listed_ids(client, stage="sold") == []
    assert client.get("/api/cars", params={"stage": "parked"}).status_code == 422


@pytest.mark.parametrize(
    ("q", "found"),
    [
        ("", ["camry", "civic", "f150"]),
        ("toyota", ["camry"]),
        ("CIVIC", ["civic"]),
        ("2015", ["civic"]),
        ("201", ["camry", "civic"]),
        ("004352", ["camry"]),
        ("1ftfw", ["f150"]),
        ("lot-77", ["f150"]),
        ("  honda   2015 ", ["civic"]),
        ("honda 2018", []),
        ("%", []),
        ("_", []),
    ],
)
def test_search_finds_words_in_year_make_model_vin_and_lot(
    client: TestClient, owner: User, db: Session, q: str, found: list[str]
) -> None:
    cars = {
        "camry": make_car(db, owner, year=2018, make="Toyota", model="Camry", vin=VIN),
        "civic": make_car(db, owner, year=2015, make="Honda", model="Civic", lot_number="55"),
        "f150": make_car(
            db,
            owner,
            year=2009,
            make="Ford",
            model="F150",
            vin="1FTFW1E80AFB12345",
            lot_number="LOT-77",
        ),
    }

    assert sorted(listed_ids(client, q=q)) == sorted(cars[name].id for name in found)


def test_search_and_stage_filter_combine(client: TestClient, owner: User, db: Session) -> None:
    make_car(db, owner, make="Toyota")
    repair = make_car(db, owner, Stage.REPAIR, make="Toyota")
    make_car(db, owner, Stage.REPAIR, make="Honda")

    assert listed_ids(client, q="toyota", stage="repair") == [repair.id]


def test_detail_has_the_history_oldest_first(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)
    client.post(
        f"/api/cars/{car.id}/stage",
        json={"stage": "bought", "date": "2026-03-03", "purchase_price_cents": 850_000},
    )
    client.post(f"/api/cars/{car.id}/stage", json={"stage": "repair", "date": "2026-03-10"})

    detail = client.get(f"/api/cars/{car.id}").json()

    assert [(change["stage"], change["date"]) for change in detail["stage_changes"]] == [
        ("bidding", "2026-03-02"),
        ("bought", "2026-03-03"),
        ("repair", "2026-03-10"),
    ]


def test_a_backdated_move_is_listed_by_its_date(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner)

    moved = client.post(
        f"/api/cars/{car.id}/stage",
        json={"stage": "bought", "date": "2026-03-01", "purchase_price_cents": 850_000},
    ).json()

    assert [change["stage"] for change in moved["stage_changes"]] == ["bought", "bidding"]
    assert moved == client.get(f"/api/cars/{car.id}").json()
    # It is still the stage the car is in now.
    assert (moved["stage"], moved["stage_date"]) == ("bought", "2026-03-01")


def test_missing_car_is_not_found(client: TestClient, owner: User) -> None:
    assert client.get("/api/cars/999999").status_code == 404


# Editing


def test_edit_changes_only_the_fields_sent(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT, color="Red", trim="LE")

    response = client.patch(
        f"/api/cars/{car.id}",
        json={"color": "Blue", "trim": None, "mileage": 98_000, "vin": "1hgcm82633a004352"},
    )

    assert response.status_code == 200
    edited = response.json()
    assert (edited["color"], edited["trim"], edited["mileage"]) == ("Blue", None, 98_000)
    assert edited["vin"] == VIN
    assert (edited["make"], edited["purchase_price_cents"]) == ("Toyota", 850_000)
    assert edited["stage_changes"] == client.get(f"/api/cars/{car.id}").json()["stage_changes"]


def test_edit_the_purchase_of_a_bought_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)

    response = client.patch(
        f"/api/cars/{car.id}",
        json={"purchase_price_cents": 800_000, "purchase_date": "2026-03-04"},
    )

    assert response.status_code == 200
    assert response.json()["purchase_price_cents"] == 800_000
    assert response.json()["purchase_date"] == "2026-03-04"


@pytest.mark.parametrize(
    ("stage", "fields", "errors"),
    [
        (Stage.BIDDING, {"make": None}, {"make": "Required"}),
        (Stage.BIDDING, {"year": None, "model": " "}, {"year": "Required", "model": "Required"}),
        (Stage.BIDDING, {"stage": "bought"}, {"stage": "Extra inputs are not permitted"}),
        (
            Stage.BIDDING,
            {"sale_price_cents": 1},
            {"sale_price_cents": "Extra inputs are not permitted"},
        ),
        (
            Stage.BIDDING,
            {"purchase_price_cents": 1},
            {"purchase_price_cents": "Not allowed for a car in bidding"},
        ),
        (
            Stage.BIDDING,
            {"lost_sold_for_cents": 1},
            {"lost_sold_for_cents": "Only for a car that was lost"},
        ),
        (
            Stage.LISTED,
            {"purchase_price_cents": None},
            {"purchase_price_cents": "Required for a car in listed"},
        ),
        (
            Stage.SOLD,
            {"purchase_date": "2026-06-01"},
            {"sale_date": "Cannot be before the purchase date"},
        ),
    ],
)
def test_invalid_edits_are_refused(
    client: TestClient,
    owner: User,
    db: Session,
    stage: Stage,
    fields: dict[str, Any],
    errors: dict[str, str],
) -> None:
    car = make_car(db, owner, stage)
    before = client.get(f"/api/cars/{car.id}").json()

    assert field_errors(client.patch(f"/api/cars/{car.id}", json=fields)) == errors
    assert client.get(f"/api/cars/{car.id}").json() == before


def test_edit_the_lost_price_of_a_lost_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LOST)

    response = client.patch(f"/api/cars/{car.id}", json={"lost_sold_for_cents": 910_000})

    assert response.json()["lost_sold_for_cents"] == 910_000


def test_edit_to_a_vin_in_use_is_refused(client: TestClient, owner: User, db: Session) -> None:
    make_car(db, owner, vin=VIN)
    car = make_car(db, owner)

    response = client.patch(f"/api/cars/{car.id}", json={"vin": VIN})

    assert response.status_code == 409
    assert client.get(f"/api/cars/{car.id}").json()["vin"] is None


# Moving through stages

ALLOWED_MOVES = (
    {(Stage.BIDDING, Stage.LOST), (Stage.LOST, Stage.BIDDING)}
    | {(Stage.BIDDING, stage) for stage in WORKING_STAGES}
    | {(old, new) for old, new in product(WORKING_STAGES, WORKING_STAGES) if old != new}
)


@pytest.mark.parametrize(("old", "new"), list(product(Stage, Stage)))
def test_every_stage_move(
    client: TestClient, owner: User, db: Session, old: Stage, new: Stage
) -> None:
    car = make_car(db, owner, old)
    body: dict[str, Any] = {"stage": new, "date": MOVE_DATE.isoformat()}
    if old == Stage.BIDDING and new in PURCHASED_STAGES:
        body["purchase_price_cents"] = 850_000

    response = client.post(f"/api/cars/{car.id}/stage", json=body)

    detail = client.get(f"/api/cars/{car.id}").json()
    if (old, new) in ALLOWED_MOVES:
        assert response.status_code == 200
        assert response.json() == detail
        assert detail["stage"] == new
        assert detail["stage_date"] == MOVE_DATE.isoformat()
        assert [change["stage"] for change in detail["stage_changes"]] == [old, new]
    else:
        assert response.status_code == 409
        assert detail["stage"] == old
        assert [change["stage"] for change in detail["stage_changes"]] == [old]


@pytest.mark.parametrize(
    ("old", "new", "message"),
    [
        (Stage.BIDDING, Stage.BIDDING, "The car is already in bidding."),
        (Stage.LISTED, Stage.SOLD, "Record a sale to move a car to sold."),
        (Stage.BIDDING, Stage.SOLD, "Record a sale to move a car to sold."),
        (Stage.SOLD, Stage.LISTED, "Undo the sale to move a sold car back to listed."),
        (Stage.REPAIR, Stage.LOST, "Only a car in bidding can be lost."),
        (Stage.LOST, Stage.BOUGHT, "A lost car can only go back to bidding."),
        (Stage.BOUGHT, Stage.BIDDING, "Undo the win to move a bought car back to bidding."),
    ],
)
def test_refused_moves_say_why(
    client: TestClient, owner: User, db: Session, old: Stage, new: Stage, message: str
) -> None:
    car = make_car(db, owner, old)

    response = client.post(f"/api/cars/{car.id}/stage", json={"stage": new})

    assert response.json() == {"detail": message}


def test_winning_records_the_purchase(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)

    response = client.post(
        f"/api/cars/{car.id}/stage",
        json={"stage": "bought", "date": "2026-03-03", "purchase_price_cents": 845_000},
    )

    won = response.json()
    assert (won["stage"], won["purchase_price_cents"], won["purchase_date"]) == (
        "bought",
        845_000,
        "2026-03-03",
    )


def test_the_move_date_is_today_when_left_out(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)

    won = client.post(
        f"/api/cars/{car.id}/stage", json={"stage": "bought", "purchase_price_cents": 845_000}
    ).json()

    assert won["purchase_date"] == won["stage_date"] == today().isoformat()


def test_winning_straight_to_a_later_stage_records_the_purchase(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner)

    response = client.post(
        f"/api/cars/{car.id}/stage",
        json={
            "stage": "listed",
            "date": "2026-03-20",
            "purchase_price_cents": 845_000,
            "asking_price_cents": 1_300_000,
        },
    )

    listed = response.json()
    assert listed["purchase_date"] == listed["listed_date"] == "2026-03-20"
    assert listed["asking_price_cents"] == 1_300_000


def test_winning_needs_the_price(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)

    response = client.post(f"/api/cars/{car.id}/stage", json={"stage": "shipping"})

    assert field_errors(response) == {"purchase_price_cents": "Required when winning a bid"}
    assert client.get(f"/api/cars/{car.id}").json()["stage"] == "bidding"


@pytest.mark.parametrize(
    ("old", "body", "errors"),
    [
        (
            Stage.BOUGHT,
            {"stage": "repair", "purchase_price_cents": 1},
            {"purchase_price_cents": "Only when winning a bid"},
        ),
        (
            Stage.BIDDING,
            {"stage": "lost", "purchase_price_cents": 1},
            {"purchase_price_cents": "Only when winning a bid"},
        ),
        (
            Stage.BOUGHT,
            {"stage": "repair", "asking_price_cents": 1},
            {"asking_price_cents": "Only when listing the car"},
        ),
        (
            Stage.BOUGHT,
            {"stage": "repair", "lost_sold_for_cents": 1},
            {"lost_sold_for_cents": "Only when the car was lost"},
        ),
        (
            Stage.BOUGHT,
            {"stage": "repair", "date": "soon"},
            {"date": "Input should be a valid date or datetime, input is too short"},
        ),
        (
            Stage.BOUGHT,
            {"stage": "repair", "sale_date": "2026-05-15"},
            {"sale_date": "Extra inputs are not permitted"},
        ),
    ],
)
def test_out_of_place_move_fields_are_refused(
    client: TestClient,
    owner: User,
    db: Session,
    old: Stage,
    body: dict[str, Any],
    errors: dict[str, str],
) -> None:
    car = make_car(db, owner, old)

    assert field_errors(client.post(f"/api/cars/{car.id}/stage", json=body)) == errors
    assert client.get(f"/api/cars/{car.id}").json()["stage"] == old


def test_moving_back_and_forth_between_bought_and_listed_keeps_the_purchase(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)

    for stage in ["repair", "bought", "listed"]:
        assert client.post(f"/api/cars/{car.id}/stage", json={"stage": stage}).status_code == 200

    detail = client.get(f"/api/cars/{car.id}").json()
    assert detail["purchase_price_cents"] == 850_000
    assert detail["purchase_date"] == PURCHASE_DATE.isoformat()
    assert detail["listed_date"] == today().isoformat()
    assert [change["stage"] for change in detail["stage_changes"]] == [
        "listed",
        "repair",
        "bought",
        "listed",
    ]


def test_losing_records_what_the_car_sold_for(client: TestClient, owner: User, db: Session) -> None:
    unknown = make_car(db, owner)
    known = make_car(db, owner)

    lost = client.post(f"/api/cars/{unknown.id}/stage", json={"stage": "lost"}).json()
    lost_known = client.post(
        f"/api/cars/{known.id}/stage", json={"stage": "lost", "lost_sold_for_cents": 910_000}
    ).json()

    assert (lost["stage"], lost["lost_sold_for_cents"]) == ("lost", None)
    assert (lost_known["stage"], lost_known["lost_sold_for_cents"]) == ("lost", 910_000)


def test_back_to_bidding_clears_the_lost_price(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LOST, lost_sold_for_cents=910_000)

    again = client.post(f"/api/cars/{car.id}/stage", json={"stage": "bidding"}).json()

    assert (again["stage"], again["lost_sold_for_cents"]) == ("bidding", None)


def test_back_to_bidding_with_a_vin_in_use_is_refused(
    client: TestClient, owner: User, db: Session
) -> None:
    lost = make_car(db, owner, Stage.LOST, vin=VIN)
    make_car(db, owner, Stage.REPAIR, vin=VIN)

    response = client.post(f"/api/cars/{lost.id}/stage", json={"stage": "bidding"})

    assert response.status_code == 409
    assert response.json() == {"detail": "Another car that is not sold or lost has this VIN."}
    assert client.get(f"/api/cars/{lost.id}").json()["stage"] == "lost"


# Undoing a win


def undo_win(client: TestClient, car: Car) -> Any:
    return client.delete(f"/api/cars/{car.id}/purchase")


def history(car: dict[str, Any]) -> list[tuple[str, str]]:
    return [(change["stage"], change["date"]) for change in car["stage_changes"]]


@pytest.mark.parametrize("stage", WORKING_STAGES)
def test_undo_a_win(client: TestClient, owner: User, db: Session, stage: Stage) -> None:
    car = make_car(
        db,
        owner,
        stage,
        max_bid_cents=900_000,
        asking_price_cents=1_300_000,
        pickup_deadline=PURCHASE_DATE,
        listed_date=PURCHASE_DATE if stage == Stage.LISTED else None,
        listed_where="Facebook",
        damage_notes="Scratched hood",
    )

    response = undo_win(client, car)

    assert response.status_code == 200
    undone = response.json()
    assert response.json() == client.get(f"/api/cars/{car.id}").json()
    assert (undone["stage"], undone["stage_date"]) == ("bidding", today().isoformat())
    assert (
        undone["purchase_price_cents"],
        undone["purchase_date"],
        undone["pickup_deadline"],
        undone["listed_date"],
    ) == (None, None, None, None)
    # The rest of the details stay.
    assert (
        undone["max_bid_cents"],
        undone["asking_price_cents"],
        undone["listed_where"],
        undone["damage_notes"],
    ) == (900_000, 1_300_000, "Facebook", "Scratched hood")
    # Every stage change is kept.
    assert history(undone) == [
        (stage, PURCHASE_DATE.isoformat()),
        ("bidding", today().isoformat()),
    ]


def test_after_an_undone_win_the_car_can_be_won_or_lost_again(
    client: TestClient, owner: User, db: Session
) -> None:
    won = make_car(db, owner, Stage.BOUGHT, vin=VIN)
    lost = make_car(db, owner, Stage.REPAIR)
    undo_win(client, won)
    undo_win(client, lost)

    won_again = client.post(
        f"/api/cars/{won.id}/stage",
        json={"stage": "bought", "date": MOVE_DATE.isoformat(), "purchase_price_cents": 800_000},
    )
    lost_now = client.post(
        f"/api/cars/{lost.id}/stage", json={"stage": "lost", "lost_sold_for_cents": 910_000}
    )

    assert won_again.status_code == 200
    assert (
        won_again.json()["stage"],
        won_again.json()["purchase_price_cents"],
        won_again.json()["purchase_date"],
        won_again.json()["vin"],
    ) == ("bought", 800_000, MOVE_DATE.isoformat(), VIN)
    assert lost_now.status_code == 200
    assert (lost_now.json()["stage"], lost_now.json()["lost_sold_for_cents"]) == ("lost", 910_000)


def test_an_undone_win_has_no_costs_or_results(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    kept = make_car(db, owner, Stage.LISTED, purchase_price_cents=700_000)
    assert client.get("/api/summary").json()["money_tied_up_cents"] == 850_000 + 700_000

    undo_win(client, car)

    assert client.get(f"/api/cars/{car.id}/results").json() == {
        "detail": "A car in bidding has no costs or results, because it was not bought."
    }
    assert client.get(f"/api/cars/{kept.id}/results").status_code == 200
    assert client.get("/api/summary").json()["money_tied_up_cents"] == 700_000


def assert_unchanged(client: TestClient, car: Car, stage: Stage) -> None:
    detail = client.get(f"/api/cars/{car.id}").json()
    assert (detail["stage"], detail["purchase_price_cents"], detail["purchase_date"]) == (
        stage,
        850_000,
        PURCHASE_DATE.isoformat(),
    )
    assert history(detail) == [(stage, (car.sale_date or PURCHASE_DATE).isoformat())]


@pytest.mark.parametrize(
    ("expenses", "message"),
    [
        (1, "This car has 1 expense. Delete it first."),
        (2, "This car has 2 expenses. Delete them first."),
    ],
)
def test_a_win_with_expenses_is_not_undone(
    client: TestClient, owner: User, db: Session, expenses: int, message: str
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    for _ in range(expenses):
        make_expense(db, car)

    response = undo_win(client, car)

    assert response.status_code == 409
    assert response.json() == {"detail": message}
    assert_unchanged(client, car, Stage.REPAIR)
    assert db.scalar(select(func.count()).select_from(Expense)) == expenses


def test_a_win_in_a_loan_is_not_undone(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    other = make_car(db, owner, Stage.BOUGHT)
    make_loan(db, owner, {car: 500_000, other: 400_000}, lender="Westlake Floor Plan")

    response = undo_win(client, car)

    assert response.status_code == 409
    assert response.json() == {
        "detail": "This car is in a loan with Westlake Floor Plan. Remove it from the loan first."
    }
    assert_unchanged(client, car, Stage.BOUGHT)
    assert db.scalar(select(func.count()).select_from(LoanShare)) == 2


def test_a_refused_undo_names_everything_in_the_way(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    make_expense(db, car)
    make_loan(db, owner, {car: 500_000}, lender="Credit Union")

    response = undo_win(client, car)

    assert response.status_code == 409
    assert response.json() == {
        "detail": "This car has 1 expense. Delete it first."
        " This car is in a loan with Credit Union. Remove it from the loan first."
    }
    assert_unchanged(client, car, Stage.LISTED)


def test_a_sold_car_needs_its_sale_undone_first(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.SOLD)

    response = undo_win(client, car)

    assert response.status_code == 409
    assert response.json() == {"detail": "This car is sold. Undo the sale first, then the win."}
    assert_unchanged(client, car, Stage.SOLD)
    assert client.get(f"/api/cars/{car.id}").json()["sale_date"] == SALE_DATE.isoformat()


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_a_car_not_won_has_no_win_to_undo(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)

    response = undo_win(client, car)

    assert response.status_code == 409
    assert response.json() == {
        "detail": f"A car in {stage} was not won, so there is no win to undo."
    }
    assert len(client.get(f"/api/cars/{car.id}").json()["stage_changes"]) == 1


# Deleting


def test_delete_says_what_goes_with_the_car_and_deletes_it(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    make_expense(db, car)
    make_expense(db, car, is_refund=True)
    client.post(f"/api/cars/{car.id}/stage", json={"stage": "repair"})
    kept = make_car(db, owner, Stage.REPAIR)
    make_expense(db, kept)

    preview = client.get(f"/api/cars/{car.id}/deletion")
    assert preview.status_code == 200
    assert preview.json() == {
        "expenses": 2,
        "stage_changes": 2,
        "paperwork_items": 0,
        "offers": 0,
        "notes": 0,
        "files": 0,
        "refusal": None,
    }

    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    assert client.get(f"/api/cars/{car.id}").status_code == 404
    assert listed_ids(client) == [kept.id]
    assert db.scalars(select(Expense.car_id)).all() == [kept.id]
    assert db.scalars(select(StageChange.car_id)).all() == [kept.id]


def test_a_car_in_a_loan_is_not_deleted(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    other = make_car(db, owner, Stage.REPAIR)
    make_loan(db, owner, {car: 500_000, other: 400_000}, lender="Westlake Floor Plan")
    message = "This car is in a loan with Westlake Floor Plan. Remove it from the loan first."

    assert client.get(f"/api/cars/{car.id}/deletion").json()["refusal"] == message
    response = client.delete(f"/api/cars/{car.id}")

    assert response.status_code == 409
    assert response.json()["detail"] == message
    assert client.get(f"/api/cars/{car.id}").status_code == 200
    assert db.scalar(select(func.count()).select_from(LoanShare)) == 2


def test_a_car_in_several_loans_names_every_lender(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    make_loan(db, owner, {car: 500_000}, lender="Westlake Floor Plan")
    make_loan(
        db, owner, {car: 100_000}, lender="Credit Union", start_date=PURCHASE_DATE.replace(day=4)
    )
    make_loan(db, owner, {car: 50_000}, lender="Uncle Joe", start_date=PURCHASE_DATE.replace(day=5))

    response = client.delete(f"/api/cars/{car.id}")

    assert response.json()["detail"] == (
        "This car is in loans with Westlake Floor Plan, Credit Union and Uncle Joe."
        " Remove it from the loans first."
    )


# Other users


def test_another_users_cars_are_out_of_reach(client: TestClient, owner: User, db: Session) -> None:
    theirs = make_car(db, make_user(db), Stage.BIDDING, vin=VIN)
    bought = make_car(db, make_user(db), Stage.BOUGHT)
    make_expense(db, make_car(db, make_user(db), Stage.REPAIR))
    url = f"/api/cars/{theirs.id}"

    assert client.get("/api/cars").json() == []
    assert client.get("/api/cars", params={"q": "toyota"}).json() == []
    assert client.get(url).status_code == 404
    assert client.get(f"{url}/deletion").status_code == 404
    assert client.patch(url, json={"damage_notes": "mine now"}).status_code == 404
    assert client.post(f"{url}/stage", json={"stage": "lost"}).status_code == 404
    assert client.delete(url).status_code == 404
    assert undo_win(client, bought).status_code == 404

    db.refresh(theirs)
    assert (theirs.stage, theirs.damage_notes) == (Stage.BIDDING, None)
    assert len(theirs.stage_changes) == 1
    db.refresh(bought)
    assert (bought.stage, bought.purchase_date) == (Stage.BOUGHT, PURCHASE_DATE)
    assert len(bought.stage_changes) == 1
    # Their VIN does not block ours.
    assert add(client, vin=VIN)["vin"] == VIN


def test_cars_need_a_login(client: TestClient, db: Session) -> None:
    car = make_car(db, make_user(db))

    assert client.get("/api/cars").status_code == 401
    assert (
        client.post("/api/cars", json={"year": 2018, "make": "A", "model": "B"}).status_code == 401
    )
    assert client.get(f"/api/cars/{car.id}").status_code == 401
    assert client.delete(f"/api/cars/{car.id}").status_code == 401
    assert undo_win(client, car).status_code == 401
