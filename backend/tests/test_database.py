import datetime as dt
import os
import subprocess
import sys

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import AlertSnooze, Car, Offer, PaperworkItem, Stage, StoredFile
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
    """Every row of the tables, without the columns that a later migration adds."""
    with get_engine().connect() as connection:
        return {
            table: [
                {column: value for column, value in row.items() if column != "pickup_deadline"}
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
