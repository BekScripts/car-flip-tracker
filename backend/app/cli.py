"""Commands for the server:

python -m app.cli create-user EMAIL
python -m app.cli reset-password EMAIL
python -m app.cli clean-files [--remove COUNT]
"""

import argparse
import getpass
import warnings
from collections.abc import Sequence

from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app import auth, files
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


def clean_files(remove: int | None) -> None:
    try:
        with get_sessionmaker()() as db:
            print(files.clean_files(db, remove))
    except files.NotCleaned as exc:
        raise SystemExit(str(exc)) from None
    except SQLAlchemyError:
        raise SystemExit("Error: could not read the table of the files.") from None
    except OSError as exc:
        raise SystemExit(f"Error: could not clean the files: {exc.strerror}.") from None


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    for name, summary in (
        ("create-user", "create a user who can log in"),
        ("reset-password", "set a new password and log the user out everywhere"),
    ):
        command = commands.add_parser(name, help=summary, description=summary)
        command.add_argument("email")
    summary = "remove files that uploads and deletions left behind"
    command = commands.add_parser("clean-files", help=summary, description=summary)
    command.add_argument(
        "--remove",
        type=int,
        metavar="COUNT",
        help="the exact number of files without a row to remove, when there are many",
    )
    args = parser.parse_args(argv)
    if args.command == "clean-files":
        clean_files(args.remove)
        return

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
