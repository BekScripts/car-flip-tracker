import datetime as dt
import os
import subprocess
import sys

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from app.db import get_engine
from app.models import Car, PaperworkItem, Stage
from tests.conftest import BACKEND_DIR
from tests.factories import make_car, make_user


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

    command.upgrade(alembic_config, "head")
    assert db.scalars(select(PaperworkItem)).all() == []
    db.add(PaperworkItem(car_id=car.id, item="notice_of_sale"))
    db.commit()

    command.downgrade(alembic_config, before_paperwork)
    command.upgrade(alembic_config, "head")
    assert db.scalars(select(Car.id)).all() == [car.id]
    command.check(alembic_config)
