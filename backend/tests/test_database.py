import datetime as dt
import os
import subprocess
import sys
import uuid
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from alembic import command, op
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import AlertSnooze, Car, CarNote, Offer, PaperworkItem, Stage, StoredFile
from tests.conftest import BACKEND_DIR
from tests.factories import make_car, make_expense, make_loan, make_loan_payment, make_user
from tests.pictures import build_file


def test_tests_use_the_test_database(db: Session) -> None:
    assert db.execute(text("SELECT current_database()")).scalar_one().endswith("_test")


def test_refuses_to_run_against_another_database() -> None:
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "tests/test_health.py"],
        cwd=BACKEND_DIR,
        env={**os.environ, "TEST_POSTGRES_DB": "carflip"},
        capture_output=True,
        text=True,
        timeout=30,
    )

    assert result.returncode == 4
    assert "must end in _test" in result.stdout + result.stderr
    assert "passed" not in result.stdout


def test_migrations_match_the_models(alembic_config: Config) -> None:
    command.check(alembic_config)


def test_migrations_go_down_and_up_again(alembic_config: Config) -> None:
    command.downgrade(alembic_config, "base")
    command.upgrade(alembic_config, "head")

    command.check(alembic_config)


def test_migrations_are_one_line(alembic_config: Config) -> None:
    script = ScriptDirectory.from_config(alembic_config)
    revisions = list(script.walk_revisions())

    assert len(script.get_heads()) == 1
    assert [revision.down_revision for revision in revisions][-1] is None
    for revision in revisions[:-1]:
        assert isinstance(revision.down_revision, str)


def test_the_paperwork_migration_goes_down_and_up_with_data(
    alembic_config: Config, db: Session
) -> None:
    """Cars already there need no paperwork rows, and going down drops only the paperwork."""
    before_paperwork = "4daa843f3545"
    owner = make_user(db)
    car = make_car(db, owner, Stage.SOLD)
    db.add_all(
        [
            PaperworkItem(car_id=car.id, item="notice_of_sale", date=dt.date(2026, 5, 20)),
            PaperworkItem(car_id=car.id, name="Keys", not_needed=True, note="With the buyer"),
        ]
    )
    db.commit()
    db.close()

    command.downgrade(alembic_config, before_paperwork)
    assert "paperwork_items" not in inspect(get_engine()).get_table_names()
    assert db.scalars(select(Car.id)).all() == [car.id]
    # A later migration changes the cars, and would wait for this read to end.
    db.rollback()

    command.upgrade(alembic_config, "head")
    assert db.scalars(select(PaperworkItem)).all() == []
    db.add(PaperworkItem(car_id=car.id, item="notice_of_sale"))
    db.commit()

    command.downgrade(alembic_config, before_paperwork)
    command.upgrade(alembic_config, "head")
    assert db.scalars(select(Car.id)).all() == [car.id]
    command.check(alembic_config)


def rows_in(tables: list[str]) -> dict[str, list[dict[str, object]]]:
    """Every row of the tables, without the columns that a later migration adds or takes out."""
    with get_engine().connect() as connection:
        return {
            table: [
                {
                    column: value
                    for column, value in row.items()
                    if column not in ("pickup_deadline", "notes")
                }
                for row in connection.execute(text(f"SELECT * FROM {table} ORDER BY id")).mappings()
            ]
            for table in tables
        }


def test_the_offers_migration_goes_down_and_up_with_data(
    alembic_config: Config, db: Session
) -> None:
    """Going down drops only the offers, and the rows already there stay as they were."""
    before_offers = "6469fcbea258"
    owner = make_user(db)
    car = make_car(db, owner, Stage.LISTED)
    sold = make_car(db, owner, Stage.SOLD)
    make_expense(db, car)
    make_loan(db, owner, {car: 500_000, sold: 400_000})
    db.add_all(
        [
            PaperworkItem(car_id=sold.id, item="notice_of_sale", date=dt.date(2026, 5, 20)),
            Offer(
                car_id=car.id,
                amount_cents=1_100_000,
                date=dt.date(2026, 6, 1),
                buyer_name="Jordan Example",
                phone="+1 (305) 555-0142",
                note="Cash",
            ),
            Offer(car_id=sold.id, amount_cents=1_200_000, date=dt.date(2026, 5, 10)),
        ]
    )
    db.commit()
    db.close()

    def old_rows() -> dict[str, list[dict[str, object]]]:
        return rows_in(
            [
                "users",
                "cars",
                "stage_changes",
                "expenses",
                "loans",
                "loan_shares",
                "paperwork_items",
            ]
        )

    kept = old_rows()

    command.downgrade(alembic_config, before_offers)
    assert "offers" not in inspect(get_engine()).get_table_names()
    assert old_rows() == kept

    command.upgrade(alembic_config, "head")
    assert db.scalars(select(Offer)).all() == []
    assert old_rows() == kept
    db.add(Offer(car_id=car.id, amount_cents=1, date=dt.date(2026, 6, 2)))
    db.commit()

    command.downgrade(alembic_config, before_offers)
    command.upgrade(alembic_config, "head")
    assert old_rows() == kept
    assert db.scalars(select(Offer)).all() == []
    command.check(alembic_config)


def test_the_alerts_migration_goes_down_and_up_with_data(
    alembic_config: Config, db: Session
) -> None:
    """Going down drops only the snoozes and the pickup deadlines. The rest stays as it was."""
    before_alerts = "198d713a169e"
    owner = make_user(db)
    car = make_car(db, owner, Stage.BOUGHT, pickup_deadline=dt.date(2026, 6, 3))
    sold = make_car(db, owner, Stage.SOLD)
    make_expense(db, car)
    loan = make_loan(db, owner, {car: 500_000, sold: 400_000})
    make_loan_payment(db, loan)
    until = dt.date(2026, 7, 1)
    db.add_all(
        [
            Offer(car_id=sold.id, amount_cents=1_200_000, date=dt.date(2026, 5, 10)),
            AlertSnooze(user_id=owner.id, kind="backup", until=until),
            AlertSnooze(
                user_id=owner.id,
                kind="sold_loan_open",
                car_id=sold.id,
                loan_id=loan.id,
                date=sold.sale_date,
                until=until,
            ),
        ]
    )
    db.commit()
    db.close()

    def old_rows() -> dict[str, list[dict[str, object]]]:
        return rows_in(
            [
                "users",
                "cars",
                "stage_changes",
                "expenses",
                "loans",
                "loan_shares",
                "loan_payments",
                "offers",
            ]
        )

    def car_columns() -> set[str]:
        return {column["name"] for column in inspect(get_engine()).get_columns("cars")}

    kept = old_rows()
    assert [len(rows) for rows in kept.values()] == [1, 2, 2, 1, 1, 2, 1, 1]

    command.downgrade(alembic_config, before_alerts)
    assert "alert_snoozes" not in inspect(get_engine()).get_table_names()
    assert "pickup_deadline" not in car_columns()
    assert old_rows() == kept

    command.upgrade(alembic_config, "head")
    assert db.scalars(select(AlertSnooze)).all() == []
    assert db.scalars(select(Car.pickup_deadline)).all() == [None, None]
    assert old_rows() == kept
    db.add(AlertSnooze(user_id=owner.id, kind="pickup", car_id=car.id, until=until))
    db.commit()

    command.downgrade(alembic_config, before_alerts)
    command.upgrade(alembic_config, "head")
    assert old_rows() == kept
    assert db.scalars(select(AlertSnooze)).all() == []
    command.check(alembic_config)


def test_the_files_migration_goes_down_only_without_files(
    alembic_config: Config, db: Session
) -> None:
    """Without the rows nobody could find the files again. The rest stays as it was."""
    before_files = "1ec27d8fe289"
    owner = make_user(db)
    car = make_car(db, owner, Stage.REPAIR)
    expense = make_expense(db, car)
    db.add_all([build_file(owner, car_id=car.id), build_file(owner, expense_id=expense.id)])
    db.commit()
    db.close()

    def every_row() -> dict[str, list[dict[str, object]]]:
        return rows_in(["users", "cars", "stage_changes", "expenses"])

    kept, kept_files = every_row(), rows_in(["files"])
    assert len(kept_files["files"]) == 2

    with pytest.raises(RuntimeError, match="The table files has rows"):
        command.downgrade(alembic_config, before_files)
    assert (every_row(), rows_in(["files"])) == (kept, kept_files)
    command.check(alembic_config)

    with get_engine().begin() as connection:
        connection.execute(StoredFile.__table__.delete())
    command.downgrade(alembic_config, before_files)
    assert "files" not in inspect(get_engine()).get_table_names()
    assert every_row() == kept

    command.upgrade(alembic_config, "head")
    assert every_row() == kept
    assert db.scalars(select(StoredFile)).all() == []
    db.rollback()
    command.check(alembic_config)


# The notes: the text of each car moves into its own table, and back


BEFORE_NOTES = "3779f08ec70b"
# Of the cars in the tests below, in the order of their id. One way or another, each is special.
MARKER = "Wintergreen"
OLD_TEXTS = [
    "a" * 4_000,
    MARKER + "b" * 4_000,
    "\N{AUTOMOBILE}" * 4_001,
    f"{MARKER}\r\n  indented\n\nlast line",
    "<script>alert('hi')</script>",
    " \r\n\t ",
    "",
    None,
]
KEPT_TEXTS = [*OLD_TEXTS[:5], None, None, None]


def run_sql(sql: str, **values: object) -> list[Any]:
    with get_engine().begin() as connection:
        result = connection.execute(text(sql), values)
        return list(result.scalars()) if result.returns_rows else []


def all_of(table: str) -> list[dict[str, object]]:
    with get_engine().connect() as connection:
        return [
            dict(row)
            for row in connection.execute(text(f"SELECT * FROM {table} ORDER BY id")).mappings()
        ]


def old_texts() -> list[str | None]:
    return run_sql("SELECT notes FROM cars ORDER BY id")


def note_texts() -> list[str]:
    return run_sql("SELECT body FROM car_notes ORDER BY car_id, id")


def revision() -> list[str]:
    return run_sql("SELECT version_num FROM alembic_version")


@pytest.fixture
def old_cars(alembic_config: Config, db: Session) -> Iterator[list[int]]:
    """Cars in the version before the notes, one for each of OLD_TEXTS. Head again at the end."""
    owner = make_user(db)
    ids = [make_car(db, owner, Stage.REPAIR).id for _ in OLD_TEXTS]
    db.close()
    command.downgrade(alembic_config, BEFORE_NOTES)
    for day, (car_id, old) in enumerate(zip(ids, OLD_TEXTS, strict=True), start=1):
        run_sql(
            "UPDATE cars SET notes = :old, created_at = :at WHERE id = :id",
            old=old,
            at=dt.datetime(2026, 4, day, 15, 30, 0, 123456, tzinfo=dt.UTC),
            id=car_id,
        )
    yield ids
    if revision() != [BEFORE_NOTES]:
        run_sql("DELETE FROM car_notes")
    command.upgrade(alembic_config, "head")


def test_the_text_of_each_car_becomes_a_note_and_goes_back(
    alembic_config: Config, old_cars: list[int]
) -> None:
    before = all_of("cars")

    command.upgrade(alembic_config, "head")

    command.check(alembic_config)
    notes = all_of("car_notes")
    assert [(note["car_id"], note["body"]) for note in notes] == [
        (car_id, old) for car_id, old in zip(old_cars, KEPT_TEXTS, strict=True) if old is not None
    ]
    created = {row["id"]: row["created_at"] for row in before}
    for note in notes:
        assert note["key"] is None
        # So it does not say that it was edited.
        assert note["created_at"] == note["updated_at"] == created[note["car_id"]]
    # The rest of each car is as it was, and there is no second copy of the text.
    assert all_of("cars") == [
        {column: value for column, value in row.items() if column != "notes"} for row in before
    ]

    command.downgrade(alembic_config, BEFORE_NOTES)

    assert "car_notes" not in inspect(get_engine()).get_table_names()
    # Only blank text is none now.
    assert all_of("cars") == [
        row | {"notes": old} for row, old in zip(before, KEPT_TEXTS, strict=True)
    ]

    command.upgrade(alembic_config, "head")
    assert [note | {"id": None} for note in all_of("car_notes")] == [
        note | {"id": None} for note in notes
    ]


def test_a_deleted_text_stays_deleted_and_an_edited_one_edited(
    alembic_config: Config, old_cars: list[int]
) -> None:
    command.upgrade(alembic_config, "head")
    run_sql("DELETE FROM car_notes WHERE car_id = :id", id=old_cars[0])
    run_sql("UPDATE car_notes SET body = 'Shorter' WHERE car_id = :id", id=old_cars[1])
    now = [None, "Shorter", *KEPT_TEXTS[2:]]

    command.downgrade(alembic_config, BEFORE_NOTES)
    assert old_texts() == now

    command.upgrade(alembic_config, "head")
    assert note_texts() == [body for body in now if body is not None]


def test_going_down_is_refused_while_there_is_a_new_note(
    alembic_config: Config, old_cars: list[int], caplog: pytest.LogCaptureFixture
) -> None:
    command.upgrade(alembic_config, "head")
    for car_id in old_cars[-2:]:
        run_sql(
            "INSERT INTO car_notes (car_id, key, body) VALUES (:id, :key, :body)",
            id=car_id,
            key=uuid.uuid4(),
            body=f"{MARKER}, and new",
        )
    before = (all_of("cars"), all_of("car_notes"), revision())

    with pytest.raises(RuntimeError) as refusal:
        command.downgrade(alembic_config, BEFORE_NOTES)

    assert str(refusal.value) == (
        "The table car_notes has notes that the version before cannot keep: 2. Nothing was changed."
    )
    assert MARKER not in caplog.text
    assert (all_of("cars"), all_of("car_notes"), revision()) == before
    command.check(alembic_config)


def failing(run: Callable[..., Any], fails: Callable[..., bool]) -> Callable[..., Any]:
    def step(*args: Any, **kwargs: Any) -> Any:
        if fails(*args):
            raise RuntimeError("The disk is full")
        return run(*args, **kwargs)

    return step


@pytest.mark.parametrize("step", ["create_table", "execute", "drop_column"])
def test_a_migration_that_fails_halfway_keeps_every_text(
    alembic_config: Config, old_cars: list[int], monkeypatch: pytest.MonkeyPatch, step: str
) -> None:
    before = (all_of("cars"), revision())

    with monkeypatch.context() as patch:
        # The first statement only locks.
        patch.setattr(op, step, failing(getattr(op, step), lambda *args: "LOCK" not in str(args)))
        with pytest.raises(RuntimeError, match="The disk is full"):
            command.upgrade(alembic_config, "head")

    assert (all_of("cars"), revision()) == before
    assert old_texts() == OLD_TEXTS
    assert "car_notes" not in inspect(get_engine()).get_table_names()


@pytest.mark.parametrize("step", ["add_column", "execute", "drop_table"])
def test_going_down_that_fails_halfway_keeps_every_note(
    alembic_config: Config, old_cars: list[int], monkeypatch: pytest.MonkeyPatch, step: str
) -> None:
    command.upgrade(alembic_config, "head")
    before = (all_of("cars"), all_of("car_notes"), revision())

    with monkeypatch.context() as patch:
        patch.setattr(op, step, failing(getattr(op, step), lambda *args: "LOCK" not in str(args)))
        with pytest.raises(RuntimeError, match="The disk is full"):
            command.downgrade(alembic_config, BEFORE_NOTES)

    assert (all_of("cars"), all_of("car_notes"), revision()) == before


def test_the_database_holds_one_old_text_for_a_car_and_no_long_new_note(
    db: Session, owner_car: Car
) -> None:
    def refused(constraint: str, *notes: CarNote) -> None:
        db.add_all(notes)
        with pytest.raises(IntegrityError, match=constraint):
            db.commit()
        db.rollback()

    car_id, key = owner_car.id, uuid.uuid4()
    refused("body_length", CarNote(car_id=car_id, key=key, body="a" * 4_001))
    refused("body_length", CarNote(car_id=car_id, body=""))
    refused(
        "uq_car_notes_car_id_key",
        CarNote(car_id=car_id, body="One"),
        CarNote(car_id=car_id, body="Two"),
    )
    refused(
        "uq_car_notes_car_id_key",
        CarNote(car_id=car_id, key=key, body="One"),
        CarNote(car_id=car_id, key=key, body="Two"),
    )
    db.add_all(
        [
            CarNote(car_id=car_id, body="a" * 10_000),
            CarNote(car_id=car_id, key=key, body="\N{AUTOMOBILE}" * 4_000),
        ]
    )
    db.commit()


@pytest.fixture
def owner_car(db: Session) -> Car:
    return make_car(db, make_user(db))
