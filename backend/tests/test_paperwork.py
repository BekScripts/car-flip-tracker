import datetime as dt
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import dates
from app.db import get_engine
from app.models import (
    PURCHASED_STAGES,
    Car,
    ChecklistItem,
    PaperworkItem,
    Stage,
    TitleType,
    User,
)
from tests.conftest import field_errors
from tests.factories import PURCHASE_DATE, make_car, make_loan, make_user

TODAY = dt.date(2026, 6, 15)
TOMORROW = TODAY + dt.timedelta(days=1)
SALE = {"sale_price_cents": 1_250_000, "sale_date": "2026-05-15"}

# The table of docs/domain.md, written out on its own: when each item belongs to the car.
WHEN = {
    "purchase_bill_of_sale": "from bought",
    "title_received": "from bought",
    "damage_photos": "salvage",
    "parts_receipts": "salvage",
    "rebuilt_inspection": "salvage",
    "rebuilt_title": "salvage",
    "lien_release": "loan",
    "title_ready": "listed and sold",
    "sale_bill_of_sale": "sold",
    "title_signed_over": "sold",
    "plate_removed": "sold",
    "notice_of_sale": "sold",
}
FROM_BOUGHT = ["purchase_bill_of_sale", "title_received"]
SALVAGE = ["damage_photos", "parts_receipts", "rebuilt_inspection", "rebuilt_title"]
SOLD_ONLY = ["sale_bill_of_sale", "title_signed_over", "plate_removed", "notice_of_sale"]


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def expected_items(stage: str, title_type: str | None, in_loan: bool) -> list[str]:
    bought = stage in PURCHASED_STAGES
    rules = {
        "from bought": bought,
        "salvage": bought and title_type == TitleType.SALVAGE,
        "loan": bought and in_loan,
        "listed and sold": stage in (Stage.LISTED, Stage.SOLD),
        "sold": stage == Stage.SOLD,
    }
    return [item for item, when in WHEN.items() if rules[when]]


def get_list(client: TestClient, car: Car | int) -> dict[str, Any]:
    car_id = car if isinstance(car, int) else car.id
    response = client.get(f"/api/cars/{car_id}/paperwork")
    assert response.status_code == 200, response.json()
    return response.json()


def keys(body: dict[str, Any]) -> list[str | None]:
    return [entry["item"] or entry["name"] for entry in body["items"]]


def entry_of(body: dict[str, Any], key: str) -> dict[str, Any]:
    return next(entry for entry in body["items"] if key in (entry["item"], entry["name"]))


def set_item(client: TestClient, car: Car, item: str, **body: Any) -> dict[str, Any]:
    response = client.put(f"/api/cars/{car.id}/paperwork/{item}", json=body)
    assert response.status_code == 200, response.json()
    return response.json()


def add_own(client: TestClient, car: Car, name: str, **body: Any) -> dict[str, Any]:
    response = client.post(f"/api/cars/{car.id}/paperwork", json={"name": name} | body)
    assert response.status_code == 201, response.json()
    return response.json()


def saved_rows(db: Session) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(PaperworkItem)) or 0


def untouched(item: str, belongs: bool = True) -> dict[str, Any]:
    return {
        "id": None,
        "item": item,
        "name": None,
        "belongs": belongs,
        "state": "missing",
        "date": None,
        "note": None,
    }


# Which items a car gets


def test_the_order_is_the_order_of_the_docs() -> None:
    assert [item.value for item in ChecklistItem] == list(WHEN)


@pytest.mark.parametrize("in_loan", [False, True], ids=["no loan", "shared loan"])
@pytest.mark.parametrize("title_type", [None, *TitleType])
@pytest.mark.parametrize("stage", list(PURCHASED_STAGES))
def test_each_item_belongs_by_stage_title_type_and_loan(
    client: TestClient,
    owner: User,
    db: Session,
    stage: Stage,
    title_type: TitleType | None,
    in_loan: bool,
) -> None:
    car = make_car(db, owner, stage, title_type=title_type)
    other = make_car(db, owner, Stage.REPAIR)
    if in_loan:
        make_loan(db, owner, {car: 500_000, other: 400_000})

    body = get_list(client, car)

    items = expected_items(stage, title_type, in_loan)
    assert body == {"items": [untouched(item) for item in items], "missing": len(items)}
    # The other car of a shared loan has its own lien release.
    assert ("lien_release" in keys(get_list(client, other))) == in_loan


@pytest.mark.parametrize("in_loan", [False, True], ids=["no loan", "loan"])
@pytest.mark.parametrize("title_type", [None, *TitleType])
@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_a_car_not_bought_has_no_paperwork(
    client: TestClient,
    owner: User,
    db: Session,
    stage: Stage,
    title_type: TitleType | None,
    in_loan: bool,
) -> None:
    assert expected_items(stage, title_type, in_loan) == []
    car = make_car(db, owner, stage, title_type=title_type)
    if in_loan:
        make_loan(db, owner, {car: 500_000})
    message = f"A car in {stage} has no paperwork, because it was not bought."

    for response in [
        client.get(f"/api/cars/{car.id}/paperwork"),
        client.put(f"/api/cars/{car.id}/paperwork/title_received", json={"state": "done"}),
        client.post(f"/api/cars/{car.id}/paperwork", json={"name": "Keys"}),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": message}
    assert saved_rows(db) == 0


def test_a_clean_car_a_salvage_car_and_a_car_in_a_shared_loan(
    client: TestClient, owner: User, db: Session
) -> None:
    clean = make_car(db, owner, Stage.SOLD, title_type=TitleType.CLEAN)
    salvage = make_car(db, owner, Stage.REPAIR, title_type=TitleType.SALVAGE)
    loaned = make_car(db, owner, Stage.LISTED)
    make_loan(db, owner, {loaned: 500_000, salvage: 400_000})

    assert keys(get_list(client, clean)) == FROM_BOUGHT + ["title_ready", *SOLD_ONLY]
    assert keys(get_list(client, salvage)) == FROM_BOUGHT + SALVAGE + ["lien_release"]
    assert keys(get_list(client, loaned)) == FROM_BOUGHT + ["lien_release", "title_ready"]


# Ticking items off


def test_done_not_needed_and_back_to_missing(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    body = set_item(client, car, "title_received", state="done", date="2026-06-01")
    assert entry_of(body, "title_received") == untouched("title_received") | {
        "state": "done",
        "date": "2026-06-01",
    }
    assert body["missing"] == 1

    body = set_item(client, car, "title_received", state="not_needed", note="  Kept by lender  ")
    assert entry_of(body, "title_received") | {"item": None} == untouched("x") | {
        "item": None,
        "state": "not_needed",
        "note": "Kept by lender",
    }
    assert body["missing"] == 1

    # A note alone keeps the item, still missing.
    body = set_item(client, car, "title_received", note="Asked the auction")
    assert entry_of(body, "title_received")["note"] == "Asked the auction"
    assert body["missing"] == 2
    assert saved_rows(db) == 1

    # Neither and no note: as if it was never touched.
    body = set_item(client, car, "title_received", state="missing", note="   ")
    assert body == {"items": [untouched(item) for item in FROM_BOUGHT], "missing": 2}
    assert saved_rows(db) == 0
    # Again, with nothing saved.
    assert set_item(client, car, "title_received") == body


def test_a_done_item_is_dated_today_when_left_out(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    body = set_item(client, car, "purchase_bill_of_sale", state="done")

    assert entry_of(body, "purchase_bill_of_sale")["date"] == TODAY.isoformat()


def test_an_item_that_does_not_belong_can_be_touched(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    body = set_item(client, car, "notice_of_sale", state="not_needed")

    assert keys(body) == [*FROM_BOUGHT, "notice_of_sale"]
    assert entry_of(body, "notice_of_sale")["belongs"] is False
    assert body["missing"] == 2


def test_own_items(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    body = add_own(client, car, "  Spare key  ")
    body = add_own(client, car, "Spare key", state="done", date="2026-06-10", note="In the drawer")
    body = add_own(client, car, "Smog check", state="not_needed")
    first, second, third = body["items"][-3:]

    assert keys(body) == [*FROM_BOUGHT, "title_ready", "Spare key", "Spare key", "Smog check"]
    assert first == {
        "id": first["id"],
        "item": None,
        "name": "Spare key",
        "belongs": True,
        "state": "missing",
        "date": None,
        "note": None,
    }
    assert (second["state"], second["date"], second["note"]) == (
        "done",
        "2026-06-10",
        "In the drawer",
    )
    assert third["state"] == "not_needed"
    assert body["missing"] == 4

    response = client.put(
        f"/api/paperwork/{first['id']}", json={"name": "Both keys", "state": "done"}
    )
    assert response.status_code == 200
    body = response.json()
    assert entry_of(body, "Both keys") | {"id": None} == untouched("x") | {
        "item": None,
        "name": "Both keys",
        "state": "done",
        "date": TODAY.isoformat(),
    }
    # Missing with no note, an own item stays.
    response = client.put(f"/api/paperwork/{second['id']}", json={"name": "Spare key"})
    assert response.json()["missing"] == 4
    assert keys(response.json())[-3:] == ["Both keys", "Spare key", "Smog check"]

    assert client.delete(f"/api/paperwork/{third['id']}").status_code == 204
    assert keys(get_list(client, car))[-2:] == ["Both keys", "Spare key"]
    assert client.delete(f"/api/paperwork/{third['id']}").status_code == 404


def test_the_order_and_the_missing_count(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD, title_type=TitleType.SALVAGE)
    add_own(client, car, "Keys")
    set_item(client, car, "notice_of_sale", state="done")
    set_item(client, car, "damage_photos", state="not_needed")
    set_item(client, car, "purchase_bill_of_sale", note="At the office")

    body = get_list(client, car)

    assert keys(body) == [*FROM_BOUGHT, *SALVAGE, "title_ready", *SOLD_ONLY, "Keys"]
    # 12 on the list, less one done and one not needed.
    assert body["missing"] == 10


# Items that stop belonging


def test_a_touched_item_stays_when_the_title_type_changes(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR, title_type=TitleType.SALVAGE)
    set_item(client, car, "damage_photos", state="done", date="2026-04-01")

    assert client.patch(f"/api/cars/{car.id}", json={"title_type": "rebuilt"}).status_code == 200
    body = get_list(client, car)
    assert keys(body) == [*FROM_BOUGHT, "damage_photos"]
    assert entry_of(body, "damage_photos")["belongs"] is False
    assert body["missing"] == 2

    # Untouched, it goes, since it does not belong. A note brings it back.
    assert keys(set_item(client, car, "damage_photos", state="missing")) == FROM_BOUGHT
    body = set_item(client, car, "damage_photos", note="Took them anyway")
    assert entry_of(body, "damage_photos")["belongs"] is False
    assert body["missing"] == 2

    client.patch(f"/api/cars/{car.id}", json={"title_type": "salvage"})
    body = get_list(client, car)
    assert keys(body) == FROM_BOUGHT + SALVAGE
    assert entry_of(body, "damage_photos")["belongs"] is True
    assert body["missing"] == 6


def test_a_touched_item_stays_when_the_sale_is_undone(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    assert client.post(f"/api/cars/{car.id}/sale", json=SALE).status_code == 200
    set_item(client, car, "notice_of_sale", state="done", date="2026-05-20")
    set_item(client, car, "title_ready", state="done", date="2026-05-14")

    assert client.delete(f"/api/cars/{car.id}/sale").status_code == 200
    body = get_list(client, car)
    assert keys(body) == [*FROM_BOUGHT, "title_ready", "notice_of_sale"]
    assert [entry["belongs"] for entry in body["items"]] == [True, True, True, False]
    assert body["missing"] == 2

    assert client.post(f"/api/cars/{car.id}/sale", json=SALE).status_code == 200
    body = get_list(client, car)
    assert keys(body) == [*FROM_BOUGHT, "title_ready", *SOLD_ONLY]
    assert entry_of(body, "notice_of_sale") | {"item": None} == untouched("x") | {
        "item": None,
        "state": "done",
        "date": "2026-05-20",
    }
    assert body["missing"] == 5


def test_a_touched_item_stays_when_the_loan_is_removed(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    other = make_car(db, owner, Stage.REPAIR)
    loan = make_loan(db, owner, {car: 500_000, other: 400_000})
    set_item(client, car, "lien_release", note="Call the lender")

    def shares(*cars: Car) -> Any:
        body = {
            "principal_cents": 400_000 * len(cars),
            "shares": [{"car_id": car.id, "principal_cents": 400_000} for car in cars],
        }
        return client.patch(f"/api/loans/{loan.id}", json=body)

    assert shares(other).status_code == 200
    body = get_list(client, car)
    assert keys(body) == [*FROM_BOUGHT, "lien_release"]
    assert entry_of(body, "lien_release")["belongs"] is False
    assert body["missing"] == 2

    assert shares(other, car).status_code == 200
    body = get_list(client, car)
    assert entry_of(body, "lien_release")["belongs"] is True
    assert body["missing"] == 3

    client.delete(f"/api/loans/{loan.id}")
    assert entry_of(get_list(client, car), "lien_release")["belongs"] is False


def test_an_undone_win_keeps_the_items_out_of_sight(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    set_item(client, car, "title_received", state="done", date="2026-06-01")
    own = add_own(client, car, "Keys")["items"][-1]
    message = "A car in bidding has no paperwork, because it was not bought."

    assert client.delete(f"/api/cars/{car.id}/purchase").status_code == 200

    for response in [
        client.get(f"/api/cars/{car.id}/paperwork"),
        client.put(f"/api/cars/{car.id}/paperwork/title_received", json={}),
        client.post(f"/api/cars/{car.id}/paperwork", json={"name": "Keys"}),
        client.put(f"/api/paperwork/{own['id']}", json={"name": "Keys", "state": "done"}),
        client.delete(f"/api/paperwork/{own['id']}"),
    ]:
        assert response.status_code == 409
        assert response.json() == {"detail": message}
    assert saved_rows(db) == 2
    assert client.get(f"/api/cars/{car.id}/deletion").json()["paperwork_items"] == 2

    moved = client.post(
        f"/api/cars/{car.id}/stage", json={"stage": "bought", "purchase_price_cents": 800_000}
    )
    assert moved.status_code == 200
    body = get_list(client, car)
    assert keys(body) == [*FROM_BOUGHT, "Keys"]
    assert entry_of(body, "title_received")["state"] == "done"


# Refused


def test_an_unknown_item(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    response = client.put(f"/api/cars/{car.id}/paperwork/smog_check", json={"state": "done"})

    assert response.status_code == 422
    assert saved_rows(db) == 0


def test_an_own_item_of_another_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    other = make_car(db, owner, Stage.BOUGHT)
    own = add_own(client, other, "Keys")["items"][-1]
    set_item(client, other, "title_received", state="done")
    table_row = db.scalar(select(PaperworkItem.id).where(PaperworkItem.item.is_not(None)))

    # Not on this car's list, and not reachable through it.
    assert keys(get_list(client, car)) == FROM_BOUGHT
    response = client.put(f"/api/cars/{car.id}/paperwork/{own['id']}", json={"state": "done"})
    assert response.status_code == 422
    # Only own items are reached by their id.
    for response in [
        client.put(f"/api/paperwork/{table_row}", json={"name": "Mine"}),
        client.delete(f"/api/paperwork/{table_row}"),
    ]:
        assert response.status_code == 404
    assert entry_of(get_list(client, other), "Keys")["state"] == "missing"
    assert saved_rows(db) == 2


@pytest.mark.parametrize(
    ("body", "errors"),
    [
        ({"state": "done", "date": TOMORROW.isoformat()}, {"date": "Must not be after today"}),
        ({"state": "done", "date": "0026-06-01"}, {"date": "Must be in 2000 or later"}),
        ({"state": "done", "date": "2026-13-01"}, None),
        ({"state": "not_needed", "date": "2026-06-01"}, {"date": "Only for a done item"}),
        ({"state": "missing", "date": "2026-06-01"}, {"date": "Only for a done item"}),
        ({"state": "finished"}, None),
        ({"note": "x" * 501}, {"note": "At most 500 characters"}),
        ({"state": "done", "not_needed": True}, None),
    ],
)
def test_refused_bodies(
    client: TestClient,
    owner: User,
    db: Session,
    body: dict[str, Any],
    errors: dict[str, str] | None,
) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    own = add_own(client, car, "Keys")["items"][-1]

    for response in [
        client.put(f"/api/cars/{car.id}/paperwork/title_received", json=body),
        client.post(f"/api/cars/{car.id}/paperwork", json={"name": "Keys"} | body),
        client.put(f"/api/paperwork/{own['id']}", json={"name": "Keys"} | body),
    ]:
        assert response.status_code == 422
        if errors is not None:
            assert field_errors(response) == errors
    assert saved_rows(db) == 1


@pytest.mark.parametrize(
    ("name", "error"),
    [("x" * 101, "At most 100 characters"), ("   ", "Required"), ("", "Required")],
)
def test_refused_names(client: TestClient, owner: User, db: Session, name: str, error: str) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    own = add_own(client, car, "Keys")["items"][-1]

    for response in [
        client.post(f"/api/cars/{car.id}/paperwork", json={"name": name}),
        client.put(f"/api/paperwork/{own['id']}", json={"name": name}),
    ]:
        assert field_errors(response) == {"name": error}
    assert field_errors(client.post(f"/api/cars/{car.id}/paperwork", json={})) == {
        "name": "Field required"
    }


def test_the_longest_name_and_note(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BOUGHT)

    body = add_own(client, car, f"  {'n' * 100}  ", note=f" {'x' * 500} ")

    assert (body["items"][-1]["name"], body["items"][-1]["note"]) == ("n" * 100, "x" * 500)


@pytest.mark.parametrize(
    "fields",
    [
        {"item": "title_received", "name": "Title"},
        {},
        {"item": "smog_check"},
        {"name": ""},
        {"name": "x" * 101},
        {"name": "Keys", "note": "x" * 501},
        {"item": "title_received", "date": dt.date(2026, 6, 1), "not_needed": True},
    ],
)
def test_the_database_refuses_bad_rows(db: Session, owner: User, fields: dict[str, Any]) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    db.add(PaperworkItem(car_id=car.id, **fields))

    with pytest.raises(IntegrityError):
        db.commit()


def test_the_database_refuses_the_same_item_twice_on_a_car(db: Session, owner: User) -> None:
    car = make_car(db, owner, Stage.BOUGHT)
    other = make_car(db, owner, Stage.BOUGHT)
    db.add_all(
        [
            PaperworkItem(car_id=car.id, item="title_received"),
            PaperworkItem(car_id=other.id, item="title_received"),
            PaperworkItem(car_id=car.id, name="Keys"),
            PaperworkItem(car_id=car.id, name="Keys"),
        ]
    )
    db.commit()

    db.add(PaperworkItem(car_id=car.id, item="title_received", not_needed=True))
    with pytest.raises(IntegrityError):
        db.commit()


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/cars/1/paperwork"),
        ("PUT", "/api/cars/1/paperwork/title_received"),
        ("POST", "/api/cars/1/paperwork"),
        ("PUT", "/api/paperwork/1"),
        ("DELETE", "/api/paperwork/1"),
    ],
)
def test_paperwork_needs_a_login(client: TestClient, method: str, path: str) -> None:
    assert client.request(method, path, json={"name": "Keys"}).status_code == 401


def test_another_users_car_and_items_are_out_of_reach(
    client: TestClient, owner: User, db: Session
) -> None:
    theirs = make_car(db, make_user(db), Stage.SOLD)
    db.add_all(
        [
            PaperworkItem(car_id=theirs.id, item="title_received", note="Theirs"),
            PaperworkItem(car_id=theirs.id, name="Their keys"),
        ]
    )
    db.commit()
    own_id = db.scalar(select(PaperworkItem.id).where(PaperworkItem.name.is_not(None)))
    url = f"/api/cars/{theirs.id}/paperwork"

    for response in [
        client.get(url),
        client.put(f"{url}/title_received", json={"state": "done"}),
        client.post(url, json={"name": "Mine"}),
        client.put(f"/api/paperwork/{own_id}", json={"name": "Mine"}),
        client.delete(f"/api/paperwork/{own_id}"),
    ]:
        assert response.status_code == 404
    db.expire_all()
    assert db.scalars(select(PaperworkItem.note).order_by(PaperworkItem.id)).all() == [
        "Theirs",
        None,
    ]
    assert db.scalars(select(PaperworkItem.name).order_by(PaperworkItem.id)).all() == [
        None,
        "Their keys",
    ]


# Deleting the car


def test_deleting_the_car_deletes_its_items(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD)
    kept = make_car(db, owner, Stage.SOLD)
    set_item(client, car, "notice_of_sale", state="done")
    set_item(client, car, "plate_removed", note="In the garage")
    add_own(client, car, "Keys")
    set_item(client, kept, "notice_of_sale", state="done")

    preview = client.get(f"/api/cars/{car.id}/deletion")
    assert preview.json() == {
        "expenses": 0,
        "stage_changes": 1,
        "paperwork_items": 3,
        "offers": 0,
        "notes": 0,
        "files": 0,
        "refusal": None,
    }
    assert client.get(f"/api/cars/{kept.id}/deletion").json()["paperwork_items"] == 1

    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    db.expire_all()
    assert db.scalars(select(PaperworkItem.car_id)).all() == [kept.id]


# Queries


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def test_queries_do_not_grow_with_the_items(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    car = make_car(db, owner, Stage.SOLD, title_type=TitleType.SALVAGE)
    make_loan(db, owner, {car: 500_000})
    add_own(client, car, "Keys")
    queries.clear()
    get_list(client, car)
    few = len(queries)

    for item in ChecklistItem:
        set_item(client, car, item, state="done", date=PURCHASE_DATE.isoformat())
    for number in range(20):
        add_own(client, car, f"Item {number}")
    queries.clear()
    body = get_list(client, car)

    assert len(body["items"]) == 12 + 21
    assert len(queries) == few
