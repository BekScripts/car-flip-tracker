import os
import subprocess
import sys

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.orm import Session

from tests.conftest import BACKEND_DIR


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
