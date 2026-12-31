"""What needs attention, and snoozing it. Each limit is the one of the table in "Alerts" in
docs/domain.md, written out here on its own."""

import datetime as dt
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import backup_status, dates
from app.db import get_engine
from app.models import (
    AlertKind,
    AlertSnooze,
    BidEstimate,
    Car,
    ChecklistItem,
    ExpenseCategory,
    Loan,
    PaperworkItem,
    Stage,
    User,
)
from app.models.alerts import SNOOZABLE_KINDS
from tests.conftest import PASSWORD, field_errors
from tests.factories import (
    make_car,
    make_expense,
    make_loan,
    make_loan_payment,
    make_user,
)

# Close to the end of a year, so that the days ahead are in the next one.
TODAY = dt.date(2026, 12, 30)
UNSOLD = [Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED]
EMPTY = {"alerts": [], "snoozed": []}

ORDER = [
    "loan_overdue",
    "auction_soon",
    "pickup",
    "loan_due",
    "auction_passed",
    "sold_loan_open",
    "backup",
    "title",
    "repairs_over",
    "listed_long",
]


def days(number: int) -> dt.date:
    return TODAY + dt.timedelta(days=number)


@pytest.fixture(autouse=True)
def set_today(monkeypatch: pytest.MonkeyPatch) -> Callable[[dt.date], None]:
    def to(day: dt.date) -> None:
        monkeypatch.setattr(dates, "today", lambda: day)

    to(TODAY)
    return to


@pytest.fixture(autouse=True)
def backup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The file the backup scripts write, with a backup made an hour ago."""
    monkeypatch.setattr(
        "app.api.alerts.read_backup_status", lambda: backup_status.read_backup_status(tmp_path)
    )
    file = tmp_path / "last-backup"
    file.write_text(backup_made(hours_ago=1))
    return file


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def backup_made(hours_ago: float) -> str:
    made = dt.datetime.now(dt.UTC) - dt.timedelta(hours=hours_ago)
    return f"{made:%Y-%m-%dT%H:%M:%SZ} 1a2b3c4d\n"


def all_alerts(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/alerts")
    assert response.status_code == 200, response.json()
    return response.json()


def kinds(client: TestClient) -> list[str]:
    body = all_alerts(client)
    assert body["snoozed"] == []
    return [alert["kind"] for alert in body["alerts"]]


def car_alert(kind: str, car: Car, date: dt.date | None, cents: int | None = None) -> Any:
    return {
        "kind": kind,
        "date": None if date is None else date.isoformat(),
        "amount_cents": cents,
        "car": {"id": car.id, "name": "2018 Toyota Camry"},
        "loan": None,
    }


def loan_alert(kind: str, loan: Loan, date: dt.date | None, cents: int) -> Any:
    return {
        "kind": kind,
        "date": None if date is None else date.isoformat(),
        "amount_cents": cents,
        "car": None,
        "loan": {"id": loan.id, "lender": "Westlake Floor Plan"},
    }


def car_in(db: Session, owner: User, stage: str, **fields: Any) -> Car:
    """A car bought or sold today, so that no other alert is about it."""
    values: dict[str, Any] = {"auction_date": None}
    if stage not in (Stage.BIDDING, Stage.LOST):
        values["purchase_date"] = TODAY
    if stage == Stage.SOLD:
        values["sale_date"] = TODAY
    return make_car(db, owner, stage, **(values | fields))


def loan_due_on(db: Session, owner: User, first_due: dt.date, **fields: Any) -> Loan:
    """A loan without interest or fees, with its first payment due on the day."""
    car = car_in(db, owner, Stage.BOUGHT)
    values = {
        "start_date": first_due - dt.timedelta(days=20),
        "first_due_date": first_due,
        "apr_basis_points": 0,
        "fees_cents": 0,
    }
    return make_loan(db, owner, {car: 500_000}, **(values | fields))


def estimate(db: Session, car: Car, repairs_cents: int) -> None:
    db.add(
        BidEstimate(
            car_id=car.id,
            repairs_cents=repairs_cents,
            shipping_cents=0,
            selling_costs_cents=0,
            other_costs_cents=0,
            auction_fee_basis_points=0,
            auction_fee_fixed_cents=0,
            target_profit_cents=0,
        )
    )
    db.commit()


def one_of_each(db: Session, owner: User, backup: Path) -> dict[str, Any]:
    """Every kind of alert once, added in the opposite order. By kind, as the API sends them."""
    backup.unlink()
    listed = car_in(db, owner, Stage.LISTED, listed_date=days(-46))
    repairs = car_in(db, owner, Stage.REPAIR)
    estimate(db, repairs, 20_000)
    make_expense(db, repairs, amount_cents=20_001)
    title = car_in(db, owner, Stage.SHIPPING, purchase_date=days(-30))
    sold = car_in(db, owner, Stage.SOLD, purchase_date=days(-20), sale_date=days(-5))
    sold_loan = make_loan(
        db,
        owner,
        {sold: 400_000},
        start_date=days(-20),
        first_due_date=days(20),
        apr_basis_points=0,
        fees_cents=0,
    )
    passed = car_in(db, owner, Stage.BIDDING, auction_date=days(-1))
    due = loan_due_on(db, owner, days(7))
    pickup = car_in(db, owner, Stage.BOUGHT, pickup_deadline=days(3))
    soon = car_in(db, owner, Stage.BIDDING, auction_date=days(1))
    overdue = loan_due_on(db, owner, days(-1))
    return {
        "loan_overdue": loan_alert("loan_overdue", overdue, None, 75_000),
        "auction_soon": car_alert("auction_soon", soon, days(1)),
        "pickup": car_alert("pickup", pickup, days(3)),
        "loan_due": loan_alert("loan_due", due, days(7), 75_000),
        "auction_passed": car_alert("auction_passed", passed, days(-1)),
        "sold_loan_open": car_alert("sold_loan_open", sold, days(-5), 400_000)
        | {"loan": {"id": sold_loan.id, "lender": "Westlake Floor Plan"}},
        "backup": {"kind": "backup", "date": None, "amount_cents": None, "car": None, "loan": None},
        "title": car_alert("title", title, days(-30)),
        "repairs_over": car_alert("repairs_over", repairs, None, 1),
        "listed_long": car_alert("listed_long", listed, days(-46)),
    }


# The list


def test_nothing_needs_attention(client: TestClient, owner: User) -> None:
    assert all_alerts(client) == EMPTY


def test_every_kind_in_the_order_of_the_table(
    client: TestClient, owner: User, db: Session, backup: Path
) -> None:
    expected = one_of_each(db, owner, backup)

    assert list(expected) == ORDER == list(AlertKind)
    assert all_alerts(client) == {"alerts": list(expected.values()), "snoozed": []}


def test_within_a_kind_the_earliest_date_then_the_id(
    client: TestClient, owner: User, db: Session
) -> None:
    later = car_in(db, owner, Stage.BIDDING, auction_date=days(-1))
    first = car_in(db, owner, Stage.BIDDING, auction_date=days(-400))
    second = car_in(db, owner, Stage.BIDDING, auction_date=days(-400))

    found = [alert["car"]["id"] for alert in all_alerts(client)["alerts"]]

    assert found == [first.id, second.id, later.id]


def test_the_name_has_the_trim(client: TestClient, owner: User, db: Session) -> None:
    car_in(db, owner, Stage.BIDDING, auction_date=TODAY, trim="XSE")

    assert all_alerts(client)["alerts"][0]["car"]["name"] == "2018 Toyota Camry XSE"


def test_it_needs_a_login(client: TestClient) -> None:
    key = {"kind": "backup"}

    assert client.get("/api/alerts").status_code == 401
    assert client.put("/api/alerts/snooze", json=key).status_code == 401
    assert client.delete("/api/alerts/snooze", params=key).status_code == 401


# When each kind is there


@pytest.mark.parametrize(
    ("day", "kind"),
    [
        (-365, "auction_passed"),
        (-1, "auction_passed"),
        (0, "auction_soon"),
        (1, "auction_soon"),
        (2, None),
    ],
)
def test_auctions(client: TestClient, owner: User, db: Session, day: int, kind: str | None) -> None:
    car = car_in(db, owner, Stage.BIDDING, auction_date=days(day))

    expected = [] if kind is None else [car_alert(kind, car, days(day))]
    assert all_alerts(client)["alerts"] == expected


@pytest.mark.parametrize("stage", [stage for stage in Stage if stage != Stage.BIDDING])
@pytest.mark.parametrize("day", [-1, 0])
def test_auctions_only_while_bidding(
    client: TestClient, owner: User, db: Session, stage: Stage, day: int
) -> None:
    car_in(db, owner, stage, auction_date=days(day))

    assert kinds(client) == []


@pytest.mark.parametrize(
    ("day", "there"), [(-40, True), (-1, True), (0, True), (2, True), (3, True), (4, False)]
)
def test_pickup(client: TestClient, owner: User, db: Session, day: int, there: bool) -> None:
    car = car_in(db, owner, Stage.BOUGHT, pickup_deadline=days(day))

    expected = [car_alert("pickup", car, days(day))] if there else []
    assert all_alerts(client)["alerts"] == expected


@pytest.mark.parametrize("stage", [stage for stage in Stage if stage != Stage.BOUGHT])
def test_pickup_only_while_bought(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car_in(db, owner, stage, pickup_deadline=TODAY)

    assert kinds(client) == []


@pytest.mark.parametrize(
    ("day", "kind"),
    [
        (-1, "loan_overdue"),
        (0, "loan_due"),
        (1, "loan_due"),
        (6, "loan_due"),
        (7, "loan_due"),
        (8, None),
    ],
)
def test_loan_payments(
    client: TestClient, owner: User, db: Session, day: int, kind: str | None
) -> None:
    loan = loan_due_on(db, owner, days(day))

    expected = {
        None: [],
        "loan_due": [loan_alert("loan_due", loan, days(day), 75_000)],
        "loan_overdue": [loan_alert("loan_overdue", loan, None, 75_000)],
    }[kind]
    assert all_alerts(client)["alerts"] == expected


def test_an_overdue_loan_does_not_also_say_what_is_due(
    client: TestClient, owner: User, db: Session
) -> None:
    """The first payment was a month before the one due today."""
    loan = loan_due_on(db, owner, dt.date(2026, 11, 30))
    assert all_alerts(client)["alerts"] == [loan_alert("loan_overdue", loan, None, 75_000)]

    make_loan_payment(db, loan, date=days(-3), amount_cents=75_000)
    assert all_alerts(client)["alerts"] == [loan_alert("loan_due", loan, TODAY, 75_000)]

    # A part of the payment leaves the rest due, and all of it leaves nothing until next month.
    make_loan_payment(db, loan, date=TODAY, amount_cents=25_000)
    assert all_alerts(client)["alerts"] == [loan_alert("loan_due", loan, TODAY, 50_000)]
    make_loan_payment(db, loan, date=TODAY, amount_cents=50_000)
    assert kinds(client) == []


def test_the_loan_amounts_are_those_of_its_page(
    client: TestClient, owner: User, db: Session
) -> None:
    """With interest, fees and a share for each of two cars, one of them sold."""
    sold = car_in(db, owner, Stage.SOLD, purchase_date=dt.date(2026, 9, 1), sale_date=days(-9))
    kept = car_in(db, owner, Stage.BOUGHT)
    terms = {"apr_basis_points": 1_899, "start_date": dt.date(2026, 9, 1)}
    overdue = make_loan(
        db, owner, {sold: 500_042, kept: 400_003}, first_due_date=dt.date(2026, 10, 1), **terms
    )
    make_loan_payment(db, overdue, date=dt.date(2026, 10, 1), amount_cents=80_001)
    due = make_loan(db, owner, {sold: 300_007}, first_due_date=dt.date(2027, 1, 2), **terms)

    def page(loan: Loan) -> dict[str, Any]:
        return client.get(f"/api/loans/{loan.id}").json()

    def share(loan: Loan) -> int:
        return next(s for s in page(loan)["shares"] if s["car"]["id"] == sold.id)["payoff_cents"]

    found = all_alerts(client)["alerts"]

    assert [(a["kind"], a["loan"]["id"], a["date"], a["amount_cents"]) for a in found] == [
        ("loan_overdue", overdue.id, None, page(overdue)["overdue_cents"]),
        ("loan_due", due.id, "2027-01-02", page(due)["next_due"]["amount_cents"]),
        ("sold_loan_open", overdue.id, days(-9).isoformat(), share(overdue)),
        ("sold_loan_open", due.id, days(-9).isoformat(), share(due)),
    ]
    assert [a["car"] and a["car"]["id"] for a in found] == [None, None, sold.id, sold.id]


@pytest.mark.parametrize("sold_on", [0, -1, -400])
def test_a_sold_car_with_an_open_loan(
    client: TestClient, owner: User, db: Session, sold_on: int
) -> None:
    """From the day of the sale until its own share is paid off, whatever the other car owes."""
    car = car_in(db, owner, Stage.SOLD, purchase_date=days(-500), sale_date=days(sold_on))
    other = car_in(db, owner, Stage.BOUGHT)
    loan = make_loan(
        db,
        owner,
        {car: 100_000, other: 100_000},
        start_date=days(-1),
        first_due_date=days(25),
        apr_basis_points=0,
        fees_cents=0,
    )

    def expected(cents: int) -> list[Any]:
        about = {"loan": {"id": loan.id, "lender": loan.lender}}
        return [car_alert("sold_loan_open", car, days(sold_on), cents) | about]

    assert all_alerts(client)["alerts"] == expected(100_000)
    make_loan_payment(db, loan, date=TODAY, amount_cents=99_999, car_id=car.id)
    assert all_alerts(client)["alerts"] == expected(1)
    make_loan_payment(db, loan, date=TODAY, amount_cents=1, car_id=car.id)
    assert kinds(client) == []


@pytest.mark.parametrize("stage", UNSOLD)
def test_an_unsold_car_may_have_an_open_loan(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = car_in(db, owner, stage)
    make_loan(db, owner, {car: 100_000}, start_date=TODAY, first_due_date=days(30))

    assert kinds(client) == []


@pytest.mark.parametrize(
    ("bought", "there"), [(0, False), (-29, False), (-30, True), (-31, True), (-400, True)]
)
@pytest.mark.parametrize("stage", UNSOLD)
def test_title(
    client: TestClient, owner: User, db: Session, stage: Stage, bought: int, there: bool
) -> None:
    car = car_in(db, owner, stage, purchase_date=days(bought))

    expected = [car_alert("title", car, days(bought))] if there else []
    assert all_alerts(client)["alerts"] == expected


def test_a_sold_car_has_no_title_alert(client: TestClient, owner: User, db: Session) -> None:
    car_in(db, owner, Stage.SOLD, purchase_date=days(-90))

    assert kinds(client) == []


@pytest.mark.parametrize(
    ("body", "there"),
    [
        ({"state": "done", "date": TODAY.isoformat()}, False),
        ({"state": "not_needed"}, False),
        ({"state": "missing", "note": "Asked the auction"}, True),
    ],
    ids=["done", "not needed", "only a note"],
)
def test_the_title_on_the_paperwork(
    client: TestClient, owner: User, db: Session, body: dict[str, str], there: bool
) -> None:
    car = car_in(db, owner, Stage.REPAIR, purchase_date=days(-30))
    # Other paperwork, also with the same name, does not matter.
    db.add_all(
        [
            PaperworkItem(car_id=car.id, name="title_received", date=TODAY),
            PaperworkItem(car_id=car.id, item=ChecklistItem.PURCHASE_BILL_OF_SALE, date=TODAY),
        ]
    )
    db.commit()
    assert kinds(client) == ["title"]

    path = f"/api/cars/{car.id}/paperwork/title_received"
    assert client.put(path, json=body).status_code == 200

    assert kinds(client) == (["title"] if there else [])


@pytest.mark.parametrize(
    ("estimated", "spent", "over"),
    [
        (50_000, 49_999, None),
        (50_000, 50_000, None),
        (50_000, 50_001, 1),
        (1, 50_000, 49_999),
        (0, 50_000, None),
        (None, 50_000, None),
    ],
)
@pytest.mark.parametrize("stage", UNSOLD)
def test_repairs(
    client: TestClient,
    owner: User,
    db: Session,
    stage: Stage,
    estimated: int | None,
    spent: int,
    over: int | None,
) -> None:
    car = car_in(db, owner, stage)
    if estimated is not None:
        estimate(db, car, estimated)
    # Every category of repairs, a refund, and a cost that is not a repair.
    make_expense(db, car, amount_cents=spent)
    make_expense(db, car, category=ExpenseCategory.LABOR, amount_cents=7_000)
    make_expense(db, car, category=ExpenseCategory.TIRES, amount_cents=7_000, is_refund=True)
    make_expense(db, car, category=ExpenseCategory.SHIPPING, amount_cents=99_000)

    expected = [] if over is None else [car_alert("repairs_over", car, None, over)]
    assert all_alerts(client)["alerts"] == expected
    groups = client.get(f"/api/cars/{car.id}/comparison").json()["groups"]
    repairs = next(group for group in groups if group["group"] == "repairs")
    assert over is None or repairs["difference_cents"] == over


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST, Stage.SOLD])
def test_repairs_only_while_unsold(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = car_in(db, owner, stage)
    estimate(db, car, 1)
    make_expense(db, car)

    assert kinds(client) == []


@pytest.mark.parametrize(
    ("listed", "there"), [(0, False), (-44, False), (-45, False), (-46, True), (-400, True)]
)
def test_listed_long(
    client: TestClient, owner: User, db: Session, listed: int, there: bool
) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(listed))

    expected = [car_alert("listed_long", car, days(listed))] if there else []
    assert all_alerts(client)["alerts"] == expected


@pytest.mark.parametrize("stage", [stage for stage in Stage if stage != Stage.LISTED])
def test_listed_long_only_while_listed(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car_in(db, owner, stage, listed_date=days(-60))

    assert kinds(client) == []


def test_a_date_that_is_not_filled_in_gives_no_alert(
    client: TestClient, owner: User, db: Session
) -> None:
    for stage in Stage:
        car_in(db, owner, stage)

    assert kinds(client) == []


# The backup


@pytest.mark.parametrize(("hours", "there"), [(0, False), (47.9, False), (48.1, True), (900, True)])
def test_an_old_backup(
    client: TestClient, owner: User, backup: Path, hours: float, there: bool
) -> None:
    backup.write_text(backup_made(hours_ago=hours))

    assert kinds(client) == (["backup"] if there else [])


@pytest.mark.parametrize(
    "content", [b"", b"yesterday\n", b"\xff\xfe\x00", b"2026-12-30T03:30:12 1a2b3c4d\n"]
)
def test_an_unreadable_backup_status(
    client: TestClient, owner: User, backup: Path, content: bytes
) -> None:
    backup.write_bytes(content)

    assert kinds(client) == ["backup"]


def test_no_backup_yet(client: TestClient, owner: User, backup: Path) -> None:
    backup.unlink()

    assert kinds(client) == ["backup"]


# Snoozing


def snooze(client: TestClient, kind: str, until: dt.date, **about: int) -> Any:
    return client.put("/api/alerts/snooze", json={"kind": kind, "until": until.isoformat()} | about)


def end_snooze(client: TestClient, kind: str, **about: int) -> Any:
    return client.delete("/api/alerts/snooze", params={"kind": kind} | about)


def saved(db: Session) -> int:
    db.expire_all()
    return db.scalar(select(func.count()).select_from(AlertSnooze)) or 0


def test_every_other_kind_can_be_snoozed_and_brought_back(
    client: TestClient, owner: User, db: Session, backup: Path
) -> None:
    expected = one_of_each(db, owner, backup)
    everything = {"alerts": list(expected.values()), "snoozed": []}

    for kind, alert in expected.items():
        about = {
            f"{name}_id": alert[name]["id"] for name in ("car", "loan") if alert[name] is not None
        }
        response = snooze(client, kind, days(2), **about)
        if kind == "loan_overdue":
            assert field_errors(response) == {"kind": "An overdue loan cannot be snoozed"}
            assert all_alerts(client) == everything
            continue
        assert response.status_code == 200, response.json()
        assert response.json() == {
            "alerts": [other for other in everything["alerts"] if other != alert],
            "snoozed": [alert | {"until": days(2).isoformat()}],
        }
        assert all_alerts(client) == response.json()

        ended = end_snooze(client, kind, **about)
        assert ended.status_code == 200
        assert ended.json() == all_alerts(client) == everything
    assert saved(db) == 0


def test_a_snoozed_alert_is_back_on_its_day(
    client: TestClient, owner: User, db: Session, set_today: Callable[[dt.date], None]
) -> None:
    """Over the end of the year."""
    car = car_in(db, owner, Stage.BOUGHT, pickup_deadline=TODAY)
    assert snooze(client, "pickup", days(4), car_id=car.id).status_code == 200

    for day in range(4):
        set_today(days(day))
        body = all_alerts(client)
        assert body["alerts"] == []
        assert [alert["until"] for alert in body["snoozed"]] == ["2027-01-03"]
    for day in (4, 5):
        set_today(days(day))
        assert all_alerts(client) == {
            "alerts": [car_alert("pickup", car, TODAY)],
            "snoozed": [],
        }


def test_snoozing_again_changes_the_day(client: TestClient, owner: User, db: Session) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))
    snooze(client, "listed_long", days(1), car_id=car.id)

    body = snooze(client, "listed_long", days(9), car_id=car.id).json()

    assert [alert["until"] for alert in body["snoozed"]] == [days(9).isoformat()]
    assert saved(db) == 1


def test_a_new_date_brings_the_alert_back(client: TestClient, owner: User, db: Session) -> None:
    car = car_in(db, owner, Stage.BIDDING, auction_date=TODAY)
    snooze(client, "auction_soon", days(30), car_id=car.id)
    assert kinds_snoozed(client) == ["auction_soon"]

    moved = client.patch(f"/api/cars/{car.id}", json={"auction_date": days(1).isoformat()})
    assert moved.status_code == 200
    assert all_alerts(client) == {
        "alerts": [car_alert("auction_soon", car, days(1))],
        "snoozed": [],
    }

    # Snoozing it with its new date replaces the old snooze.
    snooze(client, "auction_soon", days(5), car_id=car.id)
    assert kinds_snoozed(client) == ["auction_soon"]
    assert saved(db) == 1


def test_undoing_a_win_ends_the_pickup(client: TestClient, owner: User, db: Session) -> None:
    car = car_in(db, owner, Stage.BOUGHT, pickup_deadline=TODAY)
    assert kinds(client) == ["pickup"]

    undone = client.delete(f"/api/cars/{car.id}/purchase")

    assert undone.status_code == 200
    assert undone.json()["pickup_deadline"] is None
    assert all_alerts(client) == EMPTY
    won = client.post(
        f"/api/cars/{car.id}/stage",
        json={"stage": "bought", "date": TODAY.isoformat(), "purchase_price_cents": 1},
    )
    assert won.status_code == 200
    assert won.json()["pickup_deadline"] is None
    assert all_alerts(client) == EMPTY


def test_snoozing_twice_at_the_same_moment(client: TestClient, owner: User, db: Session) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))
    wait = threading.Barrier(2)

    def send(until: dt.date) -> int:
        wait.wait()
        return snooze(client, "listed_long", until, car_id=car.id).status_code

    for _ in range(10):
        with ThreadPoolExecutor(2) as pool:
            assert list(pool.map(send, [days(1), days(2)])) == [200, 200]
        assert saved(db) == 1
        assert end_snooze(client, "listed_long", car_id=car.id).status_code == 200


def kinds_snoozed(client: TestClient) -> list[str]:
    body = all_alerts(client)
    assert body["alerts"] == []
    return [alert["kind"] for alert in body["snoozed"]]


def test_the_next_loan_payment_is_not_snoozed(
    client: TestClient, owner: User, db: Session, set_today: Callable[[dt.date], None]
) -> None:
    loan = loan_due_on(db, owner, days(1), start_date=days(-10))
    snooze(client, "loan_due", days(90), loan_id=loan.id)
    assert kinds_snoozed(client) == ["loan_due"]

    make_loan_payment(db, loan, date=TODAY)
    set_today(dt.date(2027, 1, 24))
    assert all_alerts(client)["alerts"] == [
        loan_alert("loan_due", loan, dt.date(2027, 1, 31), 75_000)
    ]


def test_a_snoozed_payment_that_becomes_overdue_shows(
    client: TestClient, owner: User, db: Session, set_today: Callable[[dt.date], None]
) -> None:
    loan = loan_due_on(db, owner, TODAY)
    snooze(client, "loan_due", days(90), loan_id=loan.id)
    assert kinds_snoozed(client) == ["loan_due"]

    set_today(days(1))
    assert kinds(client) == ["loan_overdue"]


def test_a_snooze_is_for_one_car_and_one_loan(client: TestClient, owner: User, db: Session) -> None:
    """One car sold with two loans, and another one with the second loan."""
    first = car_in(db, owner, Stage.SOLD)
    second = car_in(db, owner, Stage.SOLD)
    terms: dict[str, Any] = {"start_date": TODAY, "first_due_date": days(30)}
    one = make_loan(db, owner, {first: 100_000}, **terms)
    both = make_loan(db, owner, {first: 100_000, second: 100_000}, **terms)

    body = snooze(client, "sold_loan_open", days(3), car_id=first.id, loan_id=both.id).json()

    def about(alerts: list[Any]) -> list[tuple[int, int]]:
        return [(alert["car"]["id"], alert["loan"]["id"]) for alert in alerts]

    assert about(body["snoozed"]) == [(first.id, both.id)]
    assert about(body["alerts"]) == [(first.id, one.id), (second.id, both.id)]


@pytest.mark.parametrize(
    ("until", "error"),
    [
        (days(-1), "Must be after today"),
        (TODAY, "Must be after today"),
        (days(1), None),
        (dt.date(2027, 12, 30), None),
        (dt.date(2027, 12, 31), "Must not be more than a year from today"),
    ],
    ids=str,
)
def test_until_is_from_tomorrow_to_a_year_from_now(
    client: TestClient, owner: User, db: Session, until: dt.date, error: str | None
) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))

    response = snooze(client, "listed_long", until, car_id=car.id)

    if error is None:
        assert response.status_code == 200
        assert response.json()["snoozed"][0]["until"] == until.isoformat()
    else:
        assert field_errors(response) == {"until": error}
        assert saved(db) == 0


def test_an_alert_that_is_not_there_is_refused(
    client: TestClient, owner: User, db: Session
) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))
    loan = loan_due_on(db, owner, days(8))
    refused: list[tuple[str, dict[str, int]]] = [
        ("backup", {}),
        ("title", {"car_id": car.id}),
        ("loan_due", {"loan_id": loan.id}),
        # About something else than the alert that is there.
        ("listed_long", {}),
        ("listed_long", {"car_id": car.id, "loan_id": loan.id}),
        ("listed_long", {"loan_id": car.id}),
        ("listed_long", {"car_id": 10**12}),
    ]

    for kind, about in refused:
        for response in [
            snooze(client, kind, days(1), **about),
            end_snooze(client, kind, **about),
        ]:
            assert response.status_code == 409, (kind, about)
            assert response.json() == {"detail": "This alert is not there now."}
    assert saved(db) == 0


def test_ending_a_snooze_that_is_not_there_changes_nothing(
    client: TestClient, owner: User, db: Session
) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))

    response = end_snooze(client, "listed_long", car_id=car.id)

    assert response.status_code == 200
    assert response.json() == all_alerts(client)
    assert kinds(client) == ["listed_long"]


@pytest.mark.parametrize("extra", [{"kind": "other"}, {"date": "2026-12-30"}])
def test_unknown_kinds_and_fields_are_refused(
    client: TestClient, owner: User, extra: dict[str, str]
) -> None:
    body = {"kind": "backup", "until": days(1).isoformat()} | extra

    assert list(field_errors(client.put("/api/alerts/snooze", json=body))) == list(extra)


def test_a_snooze_goes_with_its_car_and_its_loan(
    client: TestClient, owner: User, db: Session
) -> None:
    car = car_in(db, owner, Stage.LISTED, listed_date=days(-60))
    loan = loan_due_on(db, owner, days(1))
    assert snooze(client, "listed_long", days(3), car_id=car.id).status_code == 200
    assert snooze(client, "loan_due", days(3), loan_id=loan.id).status_code == 200

    assert client.delete(f"/api/cars/{car.id}").status_code == 204
    db.expire_all()
    assert [row.kind for row in db.scalars(select(AlertSnooze))] == ["loan_due"]
    assert client.delete(f"/api/loans/{loan.id}").status_code == 204
    assert saved(db) == 0
    assert all_alerts(client) == EMPTY


def test_a_snooze_goes_with_its_user(
    client: TestClient, owner: User, db: Session, backup: Path
) -> None:
    backup.unlink()
    assert snooze(client, "backup", days(1)).status_code == 200

    db.delete(db.get_one(User, owner.id))
    db.commit()

    assert saved(db) == 0


def test_the_database_keeps_one_snooze_per_alert(db: Session, owner: User) -> None:
    """Also without a car or a loan, and never one for an overdue loan."""
    db.add(AlertSnooze(user_id=owner.id, kind="backup", until=days(1)))
    db.commit()

    for kind, constraint in [
        ("backup", "uq_alert_snoozes_user_id"),
        ("loan_overdue", "ck_alert_snoozes_kind_snoozable"),
    ]:
        db.add(AlertSnooze(user_id=owner.id, kind=kind, until=days(2)))
        with pytest.raises(IntegrityError, match=constraint):
            db.commit()
        db.rollback()
    assert len(SNOOZABLE_KINDS) == len(AlertKind) - 1


# Other users


def test_another_users_cars_loans_and_snoozes(
    client: TestClient, owner: User, db: Session, backup: Path
) -> None:
    other = make_user(db)
    theirs = one_of_each(db, other, backup)
    # The backup is of everything, so everyone sees it. The rest is only theirs.
    assert all_alerts(client) == {"alerts": [theirs["backup"]], "snoozed": []}

    for kind, alert in theirs.items():
        about = {
            f"{name}_id": alert[name]["id"] for name in ("car", "loan") if alert[name] is not None
        }
        if not about:
            continue
        assert end_snooze(client, kind, **about).status_code == 409
        if kind != "loan_overdue":
            assert snooze(client, kind, days(1), **about).status_code == 409
    assert snooze(client, "backup", days(1)).status_code == 200
    assert saved(db) == 1

    # Snoozing the backup hides it for this user alone, and so does ending it.
    login = {"email": other.email, "password": PASSWORD}
    assert client.post("/api/auth/login", json=login).status_code == 200
    assert all_alerts(client) == {"alerts": list(theirs.values()), "snoozed": []}
    assert end_snooze(client, "backup").status_code == 200
    assert saved(db) == 1


# Queries


def test_queries_do_not_grow_with_the_cars_and_loans(
    client: TestClient, owner: User, db: Session, backup: Path, queries: list[str]
) -> None:
    one_of_each(db, owner, backup)
    queries.clear()
    assert len(all_alerts(client)["alerts"]) == len(ORDER)
    few = len(queries)

    for _ in range(8):
        one_of_each(db, owner, backup_again(backup))
    for alert in all_alerts(client)["alerts"][20:40]:
        about = {f"{name}_id": alert[name]["id"] for name in ("car", "loan") if alert[name]}
        assert snooze(client, alert["kind"], days(1), **about).status_code == 200
    queries.clear()
    body = all_alerts(client)

    assert len(body["alerts"]) + len(body["snoozed"]) == 9 * (len(ORDER) - 1) + 1
    assert len(body["snoozed"]) == 20
    assert len(queries) == few


def backup_again(backup: Path) -> Path:
    backup.write_text("")
    return backup
