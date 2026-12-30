import datetime as dt
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import dates
from app.config import get_settings
from app.models import Overhead, OverheadCategory, Repeat, User
from app.overhead import Schedule, amount_on, next_date, paid_dates, payments, year_totals
from tests.conftest import PASSWORD
from tests.factories import make_user

TODAY = dt.date(2026, 12, 30)


@pytest.fixture(autouse=True)
def _today(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(dates, "today", lambda: TODAY)


# The dates and amounts


def test_monthly_on_the_31st() -> None:
    # The last day of each shorter month, and the 31st again after it.
    rent = Schedule(dt.date(2026, 1, 31), 50_000, Repeat.MONTHLY)

    assert paid_dates(rent, dt.date(2026, 5, 31)) == [
        dt.date(2026, 1, 31),
        dt.date(2026, 2, 28),
        dt.date(2026, 3, 31),
        dt.date(2026, 4, 30),
        dt.date(2026, 5, 31),
    ]


def test_yearly_on_february_29() -> None:
    license_ = Schedule(dt.date(2028, 2, 29), 35_000, Repeat.YEARLY)

    assert paid_dates(license_, dt.date(2033, 1, 1)) == [
        dt.date(2028, 2, 29),
        dt.date(2029, 2, 28),
        dt.date(2030, 2, 28),
        dt.date(2031, 2, 28),
        dt.date(2032, 2, 29),
    ]


def test_the_end_date_is_the_last_day_it_can_be_paid_on() -> None:
    on_the_end = Schedule(dt.date(2026, 1, 15), 10_000, Repeat.MONTHLY, dt.date(2026, 4, 15))
    before_the_next = Schedule(dt.date(2026, 1, 15), 10_000, Repeat.MONTHLY, dt.date(2026, 5, 14))

    assert paid_dates(on_the_end, TODAY)[-1] == dt.date(2026, 4, 15)
    assert paid_dates(before_the_next, TODAY)[-1] == dt.date(2026, 4, 15)
    assert len(paid_dates(on_the_end, TODAY)) == 4
    assert next_date(on_the_end, dt.date(2026, 3, 20)) == dt.date(2026, 4, 15)
    assert next_date(on_the_end, dt.date(2026, 4, 15)) is None


def test_a_cost_paid_once() -> None:
    tools = Schedule(dt.date(2026, 6, 1), 89_900)

    assert paid_dates(tools, dt.date(2026, 5, 31)) == []
    assert paid_dates(tools, TODAY) == [dt.date(2026, 6, 1)]
    assert next_date(tools, TODAY) is None


def test_an_amount_change_part_way_through_the_year() -> None:
    # $120.00 a month from January 10, $150.00 from July 10 on: 6 x 120 + 6 x 150 = $1,620.00.
    insurance = Schedule(
        dt.date(2026, 1, 10),
        12_000,
        Repeat.MONTHLY,
        amount_changes=[(dt.date(2026, 7, 10), 15_000)],
    )
    paid = payments(1, OverheadCategory.INSURANCE, insurance, TODAY)

    assert [payment.amount_cents for payment in paid] == [12_000] * 6 + [15_000] * 6
    assert amount_on(insurance, dt.date(2026, 7, 9)) == 12_000
    assert year_totals(paid, 2026).total_cents == 162_000


def test_year_totals_by_month_and_category() -> None:
    # Insurance $100.00 every month from March. Tools $899.00 on June 1, and $50.00 in 2025.
    insurance = payments(
        1, OverheadCategory.INSURANCE, Schedule(dt.date(2026, 3, 5), 10_000, Repeat.MONTHLY), TODAY
    )
    tools = payments(
        2, OverheadCategory.TOOLS_EQUIPMENT, Schedule(dt.date(2026, 6, 1), 89_900), TODAY
    )
    last_year = payments(3, OverheadCategory.OTHER, Schedule(dt.date(2025, 8, 1), 5_000), TODAY)

    totals = year_totals([*insurance, *tools, *last_year], 2026)

    assert totals.total_cents == 10 * 10_000 + 89_900
    assert totals.by_month == [0, 0, 10_000, 10_000, 10_000, 99_900, *[10_000] * 6]
    assert totals.by_category == {
        OverheadCategory.INSURANCE: 100_000,
        OverheadCategory.TOOLS_EQUIPMENT: 89_900,
    }


# The table


def test_an_end_date_needs_a_repeat_and_comes_after_the_date(db: Session) -> None:
    owner = make_user(db)
    values: dict[str, Any] = {
        "user_id": owner.id,
        "date": dt.date(2026, 3, 1),
        "category": "insurance",
        "amount_cents": 1,
    }
    for fields, constraint in [
        ({"end_date": dt.date(2026, 4, 1)}, "end_date_only_repeating"),
        ({"repeat": "monthly", "end_date": dt.date(2026, 2, 1)}, "end_date_not_before_date"),
        ({"repeat": "weekly"}, "repeat_known"),
    ]:
        db.add(Overhead(**values | fields))
        with pytest.raises(IntegrityError, match=constraint):
            db.commit()
        db.rollback()


# The API


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


def add(client: TestClient, **fields: Any) -> dict[str, Any]:
    body = {"category": "insurance", "amount_cents": 12_000} | fields
    response = client.post("/api/overhead", json=body)
    assert response.status_code == 201, response.json()
    return response.json()


def year(client: TestClient, which: int | None = None) -> dict[str, Any]:
    response = client.get("/api/overhead/year", params={} if which is None else {"year": which})
    assert response.status_code == 200, response.json()
    return response.json()


def test_add_a_cost_paid_once(client: TestClient, owner: User) -> None:
    added = add(
        client,
        date="2026-06-01",
        category="tools_equipment",
        description=" Floor jack ",
        vendor="Harbor Freight",
        amount_cents=89_900,
    )

    assert (added["description"], added["repeat"], added["next_date"]) == ("Floor jack", None, None)
    assert added["amount_now_cents"] == 89_900
    assert year(client)["payments"] == [
        {
            "overhead_id": added["id"],
            "date": "2026-06-01",
            "category": "tools_equipment",
            "description": "Floor jack",
            "vendor": "Harbor Freight",
            "amount_cents": 89_900,
            "repeat": None,
        }
    ]


def test_the_date_is_today_when_left_out(client: TestClient, owner: User) -> None:
    assert add(client)["date"] == TODAY.isoformat()


def test_a_repeating_cost_on_the_31st_with_an_end_date(client: TestClient, owner: User) -> None:
    rent = add(
        client,
        category="rent_lot",
        date="2026-01-31",
        amount_cents=50_000,
        repeat="monthly",
        end_date="2026-05-31",
    )

    body = year(client, 2026)

    assert [payment["date"] for payment in body["payments"]] == [
        "2026-05-31",
        "2026-04-30",
        "2026-03-31",
        "2026-02-28",
        "2026-01-31",
    ]
    assert body["total_cents"] == 250_000
    assert [month["total_cents"] for month in body["months"]] == [50_000] * 5 + [0] * 7
    assert body["categories"] == [{"category": "rent_lot", "total_cents": 250_000}]
    assert rent["next_date"] is None


def test_changing_the_amount_part_way_through_the_year_keeps_the_past(
    client: TestClient, owner: User
) -> None:
    insurance = add(client, date="2026-01-10", repeat="monthly")

    response = client.post(
        f"/api/overhead/{insurance['id']}/amounts",
        json={"starts_on": "2026-07-10", "amount_cents": 15_000},
    )

    assert response.status_code == 200, response.json()
    changed = response.json()
    assert changed["amount_cents"] == 12_000
    assert changed["amount_now_cents"] == 15_000
    assert [(c["starts_on"], c["amount_cents"]) for c in changed["amount_changes"]] == [
        ("2026-07-10", 15_000)
    ]
    body = year(client)
    assert body["total_cents"] == 6 * 12_000 + 6 * 15_000
    assert body["months"][5] == {"month": 6, "total_cents": 12_000}
    assert body["months"][6] == {"month": 7, "total_cents": 15_000}


def test_a_change_on_the_same_date_replaces_it(client: TestClient, owner: User) -> None:
    insurance = add(client, date="2026-01-10", repeat="monthly")
    url = f"/api/overhead/{insurance['id']}/amounts"
    client.post(url, json={"starts_on": "2026-07-10", "amount_cents": 15_000})

    changed = client.post(url, json={"starts_on": "2026-07-10", "amount_cents": 14_000}).json()

    assert [(c["starts_on"], c["amount_cents"]) for c in changed["amount_changes"]] == [
        ("2026-07-10", 14_000)
    ]
    change_id = changed["amount_changes"][0]["id"]
    undone = client.delete(f"{url}/{change_id}").json()
    assert (undone["amount_changes"], undone["amount_now_cents"]) == ([], 12_000)


def test_a_cost_paid_once_has_no_amount_changes(client: TestClient, owner: User) -> None:
    once = add(client, date="2026-06-01")

    response = client.post(
        f"/api/overhead/{once['id']}/amounts", json={"starts_on": "2026-07-01", "amount_cents": 1}
    )

    assert response.status_code == 409


@pytest.mark.parametrize(
    ("moment", "paid"),
    [
        # 10 pm on the 14th in New York, already the 15th in UTC: not paid yet.
        (dt.datetime(2026, 3, 15, 3, 0, tzinfo=dt.UTC), ["2026-02-15", "2026-01-15"]),
        # 1 am on the 15th in New York.
        (dt.datetime(2026, 3, 15, 6, 0, tzinfo=dt.UTC), ["2026-03-15", "2026-02-15", "2026-01-15"]),
    ],
)
def test_only_dates_up_to_today_in_the_app_timezone_count(
    client: TestClient,
    owner: User,
    monkeypatch: pytest.MonkeyPatch,
    moment: dt.datetime,
    paid: list[str],
) -> None:
    settings = get_settings().model_copy(update={"app_timezone": "America/New_York"})
    monkeypatch.setattr(dates, "get_settings", lambda: settings)
    monkeypatch.setattr(dates, "today", lambda: dates.local_date(moment))
    phone = add(client, category="phone_internet", date="2026-01-15", repeat="monthly")

    body = year(client)

    assert [payment["date"] for payment in body["payments"]] == paid
    assert body["total_cents"] == len(paid) * 12_000
    expected_next = "2026-04-15" if len(paid) == 3 else "2026-03-15"
    assert client.get(f"/api/overhead/{phone['id']}").json()["next_date"] == expected_next


def test_edit_a_cost(client: TestClient, owner: User) -> None:
    rent = add(client, date="2026-01-31", repeat="monthly")

    response = client.patch(
        f"/api/overhead/{rent['id']}", json={"end_date": "2026-03-31", "vendor": "Lot owner"}
    )

    assert response.status_code == 200, response.json()
    assert (response.json()["end_date"], response.json()["vendor"]) == ("2026-03-31", "Lot owner")
    assert year(client)["total_cents"] == 3 * 12_000


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"end_date": "2026-04-01"}, "end_date"),
        ({"repeat": "monthly", "end_date": "2026-02-01"}, "end_date"),
        ({"category": "groceries"}, "category"),
        ({"amount_cents": -1}, "amount_cents"),
        ({"amount_changes": [{"starts_on": "2026-04-01", "amount_cents": 1}]}, "amount_changes"),
    ],
)
def test_refuses_what_does_not_fit(
    client: TestClient, owner: User, body: dict[str, Any], field: str
) -> None:
    payload = {"date": "2026-03-01", "category": "insurance", "amount_cents": 1} | body

    response = client.post("/api/overhead", json=payload)

    assert response.status_code == 422
    assert field in {".".join(map(str, error["loc"][1:2])) for error in response.json()["detail"]}


def test_ending_the_repeat_with_amount_changes_is_refused(client: TestClient, owner: User) -> None:
    insurance = add(client, date="2026-01-10", repeat="monthly")
    client.post(
        f"/api/overhead/{insurance['id']}/amounts",
        json={"starts_on": "2026-07-10", "amount_cents": 15_000},
    )

    response = client.patch(f"/api/overhead/{insurance['id']}", json={"repeat": None})

    assert response.status_code == 422


def test_delete_and_add_back_with_the_amount_changes(client: TestClient, owner: User) -> None:
    insurance = add(client, date="2026-01-10", repeat="monthly")
    url = f"/api/overhead/{insurance['id']}"
    client.post(f"{url}/amounts", json={"starts_on": "2026-07-10", "amount_cents": 15_000})
    before = year(client)

    deleted = client.delete(url)
    assert deleted.status_code == 200
    assert year(client)["total_cents"] == 0
    add(
        client,
        date="2026-01-10",
        repeat="monthly",
        amount_changes=[{"starts_on": "2026-07-10", "amount_cents": 15_000}],
    )

    assert year(client)["total_cents"] == before["total_cents"]


def test_other_years(client: TestClient, owner: User) -> None:
    add(client, date="2025-11-01", repeat="yearly", amount_cents=35_000)

    assert year(client, 2025)["total_cents"] == 35_000
    assert [payment["date"] for payment in year(client, 2026)["payments"]] == ["2026-11-01"]
    # November 1, 2027 is after today, so not spent yet.
    assert year(client, 2027)["total_cents"] == 0


def test_only_the_users_own_overhead(client: TestClient, owner: User, db: Session) -> None:
    other = Overhead(
        user_id=make_user(db).id,
        date=dt.date(2026, 3, 1),
        category="insurance",
        amount_cents=1,
    )
    db.add(other)
    db.commit()

    assert client.get("/api/overhead").json() == []
    assert year(client)["total_cents"] == 0
    assert client.get(f"/api/overhead/{other.id}").status_code == 404
    assert client.patch(f"/api/overhead/{other.id}", json={"amount_cents": 2}).status_code == 404
    assert client.delete(f"/api/overhead/{other.id}").status_code == 404


def test_needs_a_login(client: TestClient) -> None:
    assert client.get("/api/overhead/year").status_code == 401


def test_deleting_answers_with_what_was_deleted_at_that_moment(
    client: TestClient, owner: User
) -> None:
    # The change is made after the cost was first loaded. Undo must still get it back.
    insurance = add(client, date="2026-01-01", repeat="monthly")
    url = f"/api/overhead/{insurance['id']}"
    client.post(f"{url}/amounts", json={"starts_on": "2026-07-01", "amount_cents": 15_000})

    deleted = client.delete(url).json()

    assert [(c["starts_on"], c["amount_cents"]) for c in deleted["amount_changes"]] == [
        ("2026-07-01", 15_000)
    ]
    assert client.get(url).status_code == 404


def test_a_cost_still_to_come_is_listed_but_not_counted(client: TestClient, owner: User) -> None:
    upcoming = add(client, date="2027-01-15", category="license_bond", amount_cents=35_000)

    assert (upcoming["next_date"], upcoming["next_amount_cents"]) == ("2027-01-15", 35_000)
    assert [row["id"] for row in client.get("/api/overhead").json()] == [upcoming["id"]]
    assert year(client)["total_cents"] == 0


def test_the_next_payment_has_its_own_amount(client: TestClient, owner: User) -> None:
    # Paid on the 1st. From Dec 10 on it is $150.00, so the Jan 1 payment is $150.00 while the
    # last one, on Dec 1, was still $120.00.
    insurance = add(client, date="2026-01-01", repeat="monthly")

    changed = client.post(
        f"/api/overhead/{insurance['id']}/amounts",
        json={"starts_on": "2026-12-10", "amount_cents": 15_000},
    ).json()

    assert (changed["amount_now_cents"], changed["next_date"]) == (12_000, "2027-01-01")
    assert changed["next_amount_cents"] == 15_000


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"date": "0026-03-01"}, "date"),
        ({"date": "1999-12-31"}, "date"),
        ({"repeat": "monthly", "date": "2026-01-01", "end_date": "0026-12-01"}, "end_date"),
        (
            {
                "repeat": "monthly",
                "amount_changes": [{"starts_on": "0026-07-01", "amount_cents": 1}],
            },
            "amount_changes",
        ),
    ],
)
def test_refuses_two_digit_years(
    client: TestClient, owner: User, body: dict[str, Any], field: str
) -> None:
    payload = {"date": "2026-03-01", "category": "insurance", "amount_cents": 1} | body

    response = client.post("/api/overhead", json=payload)

    assert response.status_code == 422
    errors = {".".join(map(str, e["loc"][1:2])): e["msg"] for e in response.json()["detail"]}
    assert field in errors
    assert "2000 or later" in errors[field]


def test_refuses_a_two_digit_year_when_editing_or_changing_the_amount(
    client: TestClient, owner: User
) -> None:
    insurance = add(client, date="2026-01-10", repeat="monthly")
    url = f"/api/overhead/{insurance['id']}"

    edited = client.patch(url, json={"date": "0026-01-10"})
    changed = client.post(f"{url}/amounts", json={"starts_on": "0026-07-10", "amount_cents": 1})

    assert edited.status_code == changed.status_code == 422
    assert edited.json()["detail"][0]["loc"] == ["body", "date"]
    assert changed.json()["detail"][0]["loc"] == ["body", "starts_on"]
    assert changed.json()["detail"][0]["msg"] == "Value error, Must be in 2000 or later"


def test_two_amount_changes_on_the_same_date_are_refused(client: TestClient, owner: User) -> None:
    same_day = {"starts_on": "2026-07-01", "amount_cents": 15_000}

    response = client.post(
        "/api/overhead",
        json={
            "date": "2026-01-01",
            "category": "insurance",
            "amount_cents": 12_000,
            "repeat": "monthly",
            "amount_changes": [same_day, same_day | {"amount_cents": 16_000}],
        },
    )

    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == ["body", "amount_changes"]
