import datetime as dt
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app import dates, dealer
from app.config import get_settings
from app.db import get_engine
from app.models import Car, DealerLicense, Stage, User
from tests.conftest import PASSWORD, field_errors
from tests.factories import make_car, make_user

TODAY = dt.date(2026, 6, 15)
FIRST_DAY = dt.date(2025, 6, 15)
LONG_AGO = dt.date(2024, 1, 10)
VIN = "1HGCM82633A004352"
REAL_TODAY = dates.today


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


def get_count(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/dealer-count")
    assert response.status_code == 200, response.text
    return response.json()


def counted_ids(body: dict[str, Any]) -> list[list[int]]:
    """The record ids of each car, in the order given."""
    return [[record["id"] for record in car["records"]] for car in body["cars"]]


def bought(db: Session, user: User, on: dt.date, **fields: Any) -> Car:
    return make_car(db, user, Stage.BOUGHT, purchase_date=on, **fields)


def sold(db: Session, user: User, bought_on: dt.date, sold_on: dt.date, **fields: Any) -> Car:
    return make_car(db, user, Stage.SOLD, purchase_date=bought_on, sale_date=sold_on, **fields)


# The 12 months


@pytest.mark.parametrize(
    ("today", "first"),
    [
        (dt.date(2026, 6, 15), dt.date(2025, 6, 15)),
        (dt.date(2026, 1, 1), dt.date(2025, 1, 1)),
        (dt.date(2026, 12, 31), dt.date(2025, 12, 31)),
        (dt.date(2028, 2, 29), dt.date(2027, 2, 28)),
        (dt.date(2028, 2, 28), dt.date(2027, 2, 28)),
        (dt.date(2028, 3, 1), dt.date(2027, 3, 1)),
        (dt.date(2029, 2, 28), dt.date(2028, 2, 28)),
    ],
)
def test_first_day_is_the_same_day_a_year_ago(today: dt.date, first: dt.date) -> None:
    assert dealer.first_day(today) == first


def record(
    id: int, vin: str | None, purchase: dt.date | None, sale: dt.date | None = None
) -> dealer.Record:
    return dealer.Record(id=id, name=f"Car {id}", vin=vin, purchase_date=purchase, sale_date=sale)


def test_count_from_the_first_day_to_today_both_included() -> None:
    day_before = FIRST_DAY - dt.timedelta(days=1)
    tomorrow = TODAY + dt.timedelta(days=1)
    counted = dealer.count(
        [
            record(1, None, FIRST_DAY),
            record(2, None, day_before),
            record(3, None, TODAY),
            record(4, None, tomorrow),
            record(5, None, day_before, FIRST_DAY),
            record(6, None, TODAY, tomorrow),
        ],
        TODAY,
    )

    assert (counted.today, counted.first_day) == (TODAY, FIRST_DAY)
    # On the same latest date, the later record first.
    assert [
        [(row.record.id, row.purchase_in_period, row.sale_in_period) for row in car.records]
        for car in counted.cars
    ] == [[(6, True, False)], [(3, True, False)], [(5, False, True)], [(1, True, False)]]


def test_count_from_february_29() -> None:
    today = dt.date(2028, 2, 29)
    counted = dealer.count(
        [
            record(1, None, dt.date(2027, 2, 28)),
            record(2, None, dt.date(2027, 2, 27)),
            record(3, None, dt.date(2027, 3, 1)),
        ],
        today,
    )

    assert counted.first_day == dt.date(2027, 2, 28)
    assert [car.records[0].record.id for car in counted.cars] == [3, 1]


# GET /dealer-count


def test_no_cars(client: TestClient, owner: User) -> None:
    assert get_count(client) == {
        "today": "2026-06-15",
        "first_day": "2025-06-15",
        "count": 0,
        "cars": [],
    }


def test_bought_and_sold_in_the_period_count_once(
    client: TestClient, owner: User, db: Session
) -> None:
    car = sold(db, owner, dt.date(2025, 9, 1), dt.date(2026, 2, 1), vin=VIN, trim="LE")

    assert get_count(client) == {
        "today": "2026-06-15",
        "first_day": "2025-06-15",
        "count": 1,
        "cars": [
            {
                "vin": VIN,
                "records": [
                    {
                        "id": car.id,
                        "name": "2018 Toyota Camry LE",
                        "purchase_date": "2025-09-01",
                        "sale_date": "2026-02-01",
                        "purchase_in_period": True,
                        "sale_in_period": True,
                    }
                ],
            }
        ],
    }


def test_bought_long_ago_and_sold_in_the_period(
    client: TestClient, owner: User, db: Session
) -> None:
    car = sold(db, owner, LONG_AGO, dt.date(2026, 4, 1))
    sold(db, owner, LONG_AGO, dt.date(2024, 6, 1))

    body = get_count(client)

    assert body["count"] == 1
    assert body["cars"][0]["records"] == [
        {
            "id": car.id,
            "name": "2018 Toyota Camry",
            "purchase_date": "2024-01-10",
            "sale_date": "2026-04-01",
            "purchase_in_period": False,
            "sale_in_period": True,
        }
    ]


@pytest.mark.parametrize("stage", [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED])
def test_a_car_bought_in_the_period_counts_in_every_stage(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage, purchase_date=dt.date(2026, 1, 5))

    body = get_count(client)

    assert body["count"] == 1
    assert body["cars"][0]["records"] == [
        {
            "id": car.id,
            "name": "2018 Toyota Camry",
            "purchase_date": "2026-01-05",
            "sale_date": None,
            "purchase_in_period": True,
            "sale_in_period": False,
        }
    ]


def test_the_first_day_and_today_count_but_not_the_day_before(
    client: TestClient, owner: User, db: Session
) -> None:
    first = bought(db, owner, FIRST_DAY)
    bought(db, owner, dt.date(2025, 6, 14))
    today = sold(db, owner, LONG_AGO, TODAY)
    sold(db, owner, LONG_AGO, dt.date(2025, 6, 14))

    body = get_count(client)

    assert body["count"] == 2
    assert counted_ids(body) == [[today.id], [first.id]]


def test_from_february_29(
    client: TestClient, owner: User, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dates, "today", lambda: dt.date(2028, 2, 29))
    first = bought(db, owner, dt.date(2027, 2, 28))
    bought(db, owner, dt.date(2027, 2, 27))
    leap_day = sold(db, owner, LONG_AGO, dt.date(2028, 2, 29))

    body = get_count(client)

    assert (body["today"], body["first_day"]) == ("2028-02-29", "2027-02-28")
    assert counted_ids(body) == [[leap_day.id], [first.id]]


def test_today_is_in_app_timezone(
    client: TestClient, owner: User, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    def use_timezone(name: str) -> dt.date:
        settings = get_settings().model_copy(update={"app_timezone": name})
        monkeypatch.setattr(dates, "get_settings", lambda: settings)
        return dates.today()

    monkeypatch.setattr(dates, "today", REAL_TODAY)
    # 25 hours apart, so their dates are never the same.
    ahead = use_timezone("Pacific/Kiritimati")
    car = bought(db, owner, ahead)

    body = get_count(client)
    assert (body["today"], body["first_day"]) == (
        ahead.isoformat(),
        dealer.first_day(ahead).isoformat(),
    )
    assert counted_ids(body) == [[car.id]]

    behind = use_timezone("Pacific/Pago_Pago")
    body = get_count(client)
    assert body["today"] == behind.isoformat() < ahead.isoformat()
    assert body["count"] == 0


def test_dates_after_today_do_not_count(client: TestClient, owner: User, db: Session) -> None:
    tomorrow = TODAY + dt.timedelta(days=1)
    bought(db, owner, tomorrow)
    sold(db, owner, LONG_AGO, tomorrow)
    in_period = sold(db, owner, dt.date(2026, 6, 1), tomorrow)

    body = get_count(client)

    assert body["count"] == 1
    assert body["cars"][0]["records"] == [
        {
            "id": in_period.id,
            "name": "2018 Toyota Camry",
            "purchase_date": "2026-06-01",
            "sale_date": "2026-06-16",
            "purchase_in_period": True,
            "sale_in_period": False,
        }
    ]


def test_bids_and_lost_bids_do_not_count(client: TestClient, owner: User, db: Session) -> None:
    make_car(db, owner, Stage.BIDDING, auction_date=dt.date(2026, 6, 1))
    make_car(db, owner, Stage.LOST, auction_date=dt.date(2026, 6, 1), lost_sold_for_cents=900_000)

    assert get_count(client)["count"] == 0


def test_an_undone_win_does_not_count(client: TestClient, owner: User, db: Session) -> None:
    car = bought(db, owner, dt.date(2026, 6, 1))
    assert get_count(client)["count"] == 1

    assert client.delete(f"/api/cars/{car.id}/purchase").status_code == 200

    assert get_count(client)["count"] == 0


def test_an_undone_sale_does_not_count(client: TestClient, owner: User, db: Session) -> None:
    long_held = sold(db, owner, LONG_AGO, dt.date(2026, 6, 1))
    recent = sold(db, owner, dt.date(2026, 1, 2), dt.date(2026, 6, 1))
    assert get_count(client)["count"] == 2

    for car in (long_held, recent):
        assert client.delete(f"/api/cars/{car.id}/sale").status_code == 200

    body = get_count(client)
    assert counted_ids(body) == [[recent.id]]
    assert body["cars"][0]["records"][0]["sale_date"] is None
    assert body["cars"][0]["records"][0]["sale_in_period"] is False


def test_the_same_vin_twice_counts_once(client: TestClient, owner: User, db: Session) -> None:
    first = sold(db, owner, dt.date(2025, 7, 1), dt.date(2025, 8, 1), vin=VIN)
    again = bought(db, owner, dt.date(2026, 3, 1), vin=VIN)
    older = sold(db, owner, LONG_AGO, dt.date(2024, 3, 1), vin=VIN)
    other = bought(db, owner, dt.date(2026, 1, 1), vin="2T1BURHE0JC123456")

    body = get_count(client)

    assert body["count"] == 2
    assert [car["vin"] for car in body["cars"]] == [VIN, "2T1BURHE0JC123456"]
    assert counted_ids(body) == [[again.id, first.id], [other.id]]
    assert older.id not in counted_ids(body)[0]


def test_cars_without_a_vin_each_count(client: TestClient, owner: User, db: Session) -> None:
    one = bought(db, owner, dt.date(2026, 2, 1))
    two = bought(db, owner, dt.date(2026, 2, 1))

    body = get_count(client)

    assert body["count"] == 2
    assert [car["vin"] for car in body["cars"]] == [None, None]
    assert counted_ids(body) == [[two.id], [one.id]]


def test_the_latest_date_first(client: TestClient, owner: User, db: Session) -> None:
    bought_in_may = bought(db, owner, dt.date(2026, 5, 1))
    sold_in_june = sold(db, owner, dt.date(2025, 12, 1), dt.date(2026, 6, 2))
    sold_in_march = sold(db, owner, LONG_AGO, dt.date(2026, 3, 1))
    bought_in_july = bought(db, owner, dt.date(2025, 7, 1))

    assert counted_ids(get_count(client)) == [
        [sold_in_june.id],
        [bought_in_may.id],
        [sold_in_march.id],
        [bought_in_july.id],
    ]


def test_only_the_users_own_cars(client: TestClient, owner: User, db: Session) -> None:
    other = make_user(db)
    bought(db, other, dt.date(2026, 2, 1))
    sold(db, other, dt.date(2026, 2, 1), dt.date(2026, 3, 1), vin=VIN)
    mine = bought(db, owner, dt.date(2026, 2, 1), vin=VIN)

    assert counted_ids(get_count(client)) == [[mine.id]]


def test_the_count_is_the_same_with_a_license(client: TestClient, owner: User, db: Session) -> None:
    sold(db, owner, dt.date(2025, 9, 1), dt.date(2026, 2, 1))
    before = get_count(client)

    save_license(client, "D-12345", "2027-01-31")

    assert get_count(client) == before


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
    """One VIN sold twice, and two cars without a VIN."""
    sold(db, owner, dt.date(2025, 9, 1), dt.date(2026, 2, 1), vin=VIN)
    sold(db, owner, dt.date(2026, 3, 1), dt.date(2026, 5, 1), vin=VIN)
    bought(db, owner, dt.date(2026, 1, 1))
    sold(db, owner, LONG_AGO, dt.date(2026, 4, 1))


def test_queries_do_not_grow_with_the_cars(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    add_cars(db, owner)
    queries.clear()
    get_count(client)
    few = len(queries)

    for _ in range(5):
        add_cars(db, owner)
    queries.clear()
    body = get_count(client)

    assert body["count"] == 1 + 2 * 6
    assert len(queries) == few


def test_the_count_needs_a_login(client: TestClient) -> None:
    assert client.get("/api/dealer-count").status_code == 401


# The license


def save_license(client: TestClient, number: str, expiry_date: str) -> dict[str, Any]:
    response = client.put(
        "/api/dealer-license", json={"number": number, "expiry_date": expiry_date}
    )
    assert response.status_code == 200, response.text
    return response.json()


def get_license(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/dealer-license")
    assert response.status_code == 200, response.text
    return response.json()


def test_no_license_yet(client: TestClient, owner: User) -> None:
    assert get_license(client) == {"number": None, "expiry_date": None}


def test_save_a_license(client: TestClient, owner: User, db: Session) -> None:
    saved = save_license(client, "  VI-1234567 ", "2027-03-31")

    assert saved == {"number": "VI-1234567", "expiry_date": "2027-03-31"}
    assert get_license(client) == saved
    row = db.get_one(DealerLicense, owner.id)
    assert (row.number, row.expiry_date) == ("VI-1234567", dt.date(2027, 3, 31))


def test_replace_the_license(client: TestClient, owner: User, db: Session) -> None:
    save_license(client, "VI-1234567", "2027-03-31")

    replaced = save_license(client, "VI-7654321", "2028-03-31")

    assert replaced == {"number": "VI-7654321", "expiry_date": "2028-03-31"}
    assert get_license(client) == replaced
    assert len(db.scalars(select(DealerLicense)).all()) == 1


def test_delete_the_license_twice(client: TestClient, owner: User) -> None:
    save_license(client, "VI-1234567", "2027-03-31")

    for _ in range(2):
        response = client.delete("/api/dealer-license")
        assert response.status_code == 204
        assert response.content == b""
    assert get_license(client) == {"number": None, "expiry_date": None}


@pytest.mark.parametrize("expiry_date", ["2000-01-01", "2026-06-14", "2036-06-15"])
def test_expiry_dates_allowed(client: TestClient, owner: User, expiry_date: str) -> None:
    assert save_license(client, "VI-1", expiry_date)["expiry_date"] == expiry_date


def test_the_latest_expiry_from_february_29(
    client: TestClient, owner: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(dates, "today", lambda: dt.date(2028, 2, 29))
    assert save_license(client, "VI-1", "2038-02-28")["expiry_date"] == "2038-02-28"

    response = client.put(
        "/api/dealer-license", json={"number": "VI-1", "expiry_date": "2038-03-01"}
    )

    assert field_errors(response) == {"expiry_date": "Must be from 2000 to 2038-02-28"}


@pytest.mark.parametrize(
    ("body", "errors"),
    [
        ({"expiry_date": "2027-03-31"}, {"number": "Field required"}),
        ({"number": "VI-1"}, {"expiry_date": "Field required"}),
        ({"number": "   ", "expiry_date": "2027-03-31"}, {"number": "Required"}),
        (
            {"number": None, "expiry_date": "2027-03-31"},
            {"number": "Input should be a valid string"},
        ),
        (
            {"number": "X" * 51, "expiry_date": "2027-03-31"},
            {"number": "At most 50 characters"},
        ),
        (
            {"number": "VI-1", "expiry_date": "1999-12-31"},
            {"expiry_date": "Must be from 2000 to 2036-06-15"},
        ),
        (
            {"number": "VI-1", "expiry_date": "2036-06-16"},
            {"expiry_date": "Must be from 2000 to 2036-06-15"},
        ),
        (
            {"number": "VI-1", "expiry_date": "0027-03-31"},
            {"expiry_date": "Must be from 2000 to 2036-06-15"},
        ),
        ({"number": "VI-1", "expiry_date": None}, {"expiry_date": "Input should be a valid date"}),
        (
            {"number": "VI-1", "expiry_date": "2027-02-30"},
            {
                "expiry_date": "Input should be a valid date or datetime, day value is outside "
                "expected range"
            },
        ),
        (
            {"number": "VI-1", "expiry_date": "2027-03-31", "user_id": 1},
            {"user_id": "Extra inputs are not permitted"},
        ),
    ],
)
def test_invalid_license(
    client: TestClient, owner: User, body: dict[str, Any], errors: dict[str, str]
) -> None:
    response = client.put("/api/dealer-license", json=body)

    assert field_errors(response) == errors
    assert get_license(client) == {"number": None, "expiry_date": None}


def test_fifty_characters_are_allowed(client: TestClient, owner: User) -> None:
    assert save_license(client, " " + "X" * 50 + " ", "2027-03-31")["number"] == "X" * 50


@pytest.mark.parametrize(
    ("method", "body"),
    [
        ("GET", None),
        ("PUT", {"number": "VI-1", "expiry_date": "2027-03-31"}),
        ("DELETE", None),
    ],
)
def test_the_license_needs_a_login(
    client: TestClient, db: Session, method: str, body: dict[str, Any] | None
) -> None:
    assert client.request(method, "/api/dealer-license", json=body).status_code == 401
    assert db.scalars(select(DealerLicense)).all() == []


def test_only_the_users_own_license(client: TestClient, owner: User, db: Session) -> None:
    other = make_user(db)
    db.add(DealerLicense(user_id=other.id, number="OTHER-1", expiry_date=dt.date(2027, 1, 1)))
    db.commit()

    assert get_license(client) == {"number": None, "expiry_date": None}
    save_license(client, "MINE-1", "2028-01-01")
    assert client.delete("/api/dealer-license").status_code == 204

    db.expire_all()
    theirs = db.get_one(DealerLicense, other.id)
    assert (theirs.number, theirs.expiry_date) == ("OTHER-1", dt.date(2027, 1, 1))
    assert db.get(DealerLicense, owner.id) is None

    # Logged in as the other user, it is still theirs.
    client.post("/api/auth/logout")
    response = client.post("/api/auth/login", json={"email": other.email, "password": PASSWORD})
    assert response.status_code == 200
    assert get_license(client) == {"number": "OTHER-1", "expiry_date": "2027-01-01"}
