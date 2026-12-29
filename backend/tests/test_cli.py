import getpass
import subprocess
import sys
from collections.abc import Callable

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import auth, cli
from app.models import User, UserSession
from tests.conftest import BACKEND_DIR, EMAIL, PASSWORD

type TypePasswords = Callable[..., None]


@pytest.fixture
def type_passwords(monkeypatch: pytest.MonkeyPatch) -> TypePasswords:
    def prepare(*answers: str) -> None:
        remaining = iter(answers)
        monkeypatch.setattr(getpass, "getpass", lambda prompt: next(remaining))

    return prepare


def test_create_user(
    type_passwords: TypePasswords, db: Session, capsys: pytest.CaptureFixture[str]
) -> None:
    type_passwords(PASSWORD, PASSWORD)

    cli.main(["create-user", "Owner@Example.com"])

    user, _ = auth.log_in(db, EMAIL, PASSWORD)
    assert user.email == EMAIL
    assert PASSWORD not in capsys.readouterr().out


def test_create_user_refuses_an_existing_email(user: str, type_passwords: TypePasswords) -> None:
    type_passwords(PASSWORD, PASSWORD)

    with pytest.raises(SystemExit, match="already exists"):
        cli.main(["create-user", EMAIL])


@pytest.mark.parametrize(
    ("answers", "message"),
    [
        (("elevenchars",), "at least 12 characters"),
        ((PASSWORD, PASSWORD + "x"), "do not match"),
    ],
)
def test_bad_passwords_are_refused(
    type_passwords: TypePasswords, db: Session, answers: tuple[str, ...], message: str
) -> None:
    type_passwords(*answers)

    with pytest.raises(SystemExit, match=message):
        cli.main(["create-user", EMAIL])

    assert db.scalar(select(func.count()).select_from(User)) == 0


def test_twelve_characters_are_enough(type_passwords: TypePasswords) -> None:
    type_passwords("twelve chars", "twelve chars")

    cli.main(["create-user", EMAIL])


def test_reset_password_ends_sessions(
    user: str, type_passwords: TypePasswords, db: Session
) -> None:
    auth.log_in(db, EMAIL, PASSWORD)
    type_passwords("a brand new password", "a brand new password")

    cli.main(["reset-password", EMAIL])

    assert db.scalar(select(func.count()).select_from(UserSession)) == 0
    auth.log_in(db, EMAIL, "a brand new password")


def test_reset_password_for_an_unknown_user(type_passwords: TypePasswords) -> None:
    type_passwords(PASSWORD, PASSWORD)

    with pytest.raises(SystemExit, match="there is no user"):
        cli.main(["reset-password", EMAIL])


@pytest.mark.parametrize("command", ["create-user", "reset-password"])
def test_password_is_not_accepted_as_an_argument(command: str) -> None:
    for extra in ([PASSWORD], ["--password", PASSWORD]):
        with pytest.raises(SystemExit) as exc_info:
            cli.main([command, EMAIL, *extra])
        assert exc_info.value.code == 2


def test_refuses_to_read_a_password_without_a_terminal() -> None:
    result = subprocess.run(
        [sys.executable, "-m", "app.cli", "create-user", EMAIL],
        cwd=BACKEND_DIR,
        input=f"{PASSWORD}\n{PASSWORD}\n",
        capture_output=True,
        text=True,
        timeout=30,
        start_new_session=True,
    )

    assert result.returncode == 1
    assert "run this in a terminal" in result.stderr
