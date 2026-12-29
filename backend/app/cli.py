"""Account commands: python -m app.cli create-user EMAIL, python -m app.cli reset-password EMAIL"""

import argparse
import getpass
import warnings
from collections.abc import Sequence

from sqlalchemy.exc import OperationalError

from app import auth
from app.db import get_sessionmaker


def prompt_for_password() -> str:
    with warnings.catch_warnings():
        # Without a terminal, getpass would fall back to showing what is typed. Stop instead.
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            password = getpass.getpass("New password: ")
            auth.check_new_password(password)
            repeated = getpass.getpass("Repeat password: ")
        except getpass.GetPassWarning, EOFError:
            raise SystemExit(
                "Error: run this in a terminal, so the password can be typed."
            ) from None
    if password != repeated:
        raise ValueError("the passwords do not match")
    return password


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, summary in (
        ("create-user", "create a user who can log in"),
        ("reset-password", "set a new password and log the user out everywhere"),
    ):
        command = commands.add_parser(name, help=summary, description=summary)
        command.add_argument("email")
    args = parser.parse_args(argv)

    try:
        email = auth.normalize_email(args.email)
        password = prompt_for_password()
        with get_sessionmaker()() as db:
            if args.command == "create-user":
                auth.create_user(db, email, password)
                print(f"Created {email}.")
            else:
                auth.reset_password(db, email, password)
                print(f"Password changed for {email}. All of their sessions have ended.")
    except ValueError as exc:
        raise SystemExit(f"Error: {exc}.") from None
    except auth.UserExists:
        raise SystemExit(f"Error: {email} already exists. Use reset-password instead.") from None
    except auth.UserNotFound:
        raise SystemExit(f"Error: there is no user {email}.") from None
    except OperationalError:
        raise SystemExit("Error: could not reach the database.") from None


if __name__ == "__main__":
    main()
