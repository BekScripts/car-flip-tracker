"""Adding files at the same moment, and what an upload holds while it runs."""

import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app import files, photos
from app.api.ownership import lock_user
from app.db import get_sessionmaker
from app.models import Car, Expense, Stage, StoredFile, User
from tests.factories import make_car, make_expense
from tests.pictures import PDF, add, new_key, on_disk, open_gate
from tests.test_file_failures import clean, make_old


@pytest.fixture(autouse=True)
def gate(status_dir: Path) -> None:
    open_gate(status_dir)


@pytest.fixture
def car(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.REPAIR)


@pytest.fixture
def expense(db: Session, car: Car) -> Expense:
    return make_expense(db, car)


def rows(db: Session) -> int:
    db.rollback()
    return db.execute(select(func.count()).select_from(StoredFile)).scalar_one()


@pytest.fixture
def together(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> Iterator[Callable[..., Any]]:
    """Sends a PDF to each address. All of them pass the first checks before one is saved."""

    def send(*paths: str) -> list[Response]:
        barrier = threading.Barrier(len(paths), timeout=20)
        store = files.Upload.store

        def wait_and_store(upload: files.Upload, media_type: Any) -> Any:
            barrier.wait()
            return store(upload, media_type)

        with (
            monkeypatch.context() as patch,
            ThreadPoolExecutor(len(paths)) as pool,
        ):
            patch.setattr(files.Upload, "store", wait_and_store)
            answers = [pool.submit(add, client, path, PDF) for path in paths]
            return [answer.result(timeout=30) for answer in answers]

    yield send


def only_the_file_of_the_row(db: Session, files_dir: Path) -> None:
    """The files of the others go at once, or with the cleanup when another upload was saving."""
    assert rows(db) == 1
    kept = db.scalars(select(StoredFile.stored_name)).one()
    assert f"stored/{kept}" in on_disk(files_dir)
    assert not [path for path in on_disk(files_dir) if path.startswith("incoming/")]
    make_old(files_dir)
    clean()
    assert on_disk(files_dir) == [f"stored/{kept}"]


def codes(answers: list[Response]) -> list[int]:
    return sorted(answer.status_code for answer in answers)


def test_the_last_place_is_only_taken_once(
    db: Session,
    expense: Expense,
    files_dir: Path,
    together: Callable[..., list[Response]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files, "MAX_EXPENSE_FILES", 1)
    path = f"/api/expenses/{expense.id}/files"

    assert codes(together(path, path, path)) == [201, 409, 409]
    only_the_file_of_the_row(db, files_dir)


def test_the_limit_of_a_user_holds_across_cars(
    db: Session,
    owner: User,
    files_dir: Path,
    together: Callable[..., list[Response]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files, "MAX_USER_BYTES", 2 * len(PDF) - 1)
    paths = [
        f"/api/expenses/{make_expense(db, make_car(db, owner, Stage.REPAIR)).id}/files"
        for _ in range(3)
    ]

    assert codes(together(*paths)) == [201, 409, 409]
    only_the_file_of_the_row(db, files_dir)


def test_the_same_key_at_the_same_moment(
    db: Session, expense: Expense, files_dir: Path, together: Callable[..., list[Response]]
) -> None:
    path = f"/api/expenses/{expense.id}/files/{new_key()}"

    answers = together(path, path, path)

    assert codes(answers) == [200, 200, 201]
    assert len({answer.json()["id"] for answer in answers}) == 1
    only_the_file_of_the_row(db, files_dir)


def test_the_same_key_for_two_cars_at_the_same_moment(
    db: Session, owner: User, expense: Expense, together: Callable[..., list[Response]]
) -> None:
    other = make_expense(db, make_car(db, owner, Stage.REPAIR))
    key = new_key()

    answers = together(
        f"/api/expenses/{expense.id}/files/{key}", f"/api/expenses/{other.id}/files/{key}"
    )

    assert codes(answers) == [201, 409]
    assert rows(db) == 1


def test_nothing_is_held_while_a_file_is_received_or_converted(
    client: TestClient, db: Session, car: Car, monkeypatch: pytest.MonkeyPatch
) -> None:
    """No row lock, no transaction and no advisory lock."""
    append, convert = files.Upload.append, photos.convert
    checked = []

    def check(step: str) -> None:
        with get_sessionmaker()() as other:
            other.execute(
                text("SELECT id FROM cars WHERE id = :id FOR UPDATE NOWAIT"), {"id": car.id}
            )
            other.execute(text("SELECT id FROM users FOR UPDATE NOWAIT"))
            assert other.execute(
                select(func.pg_try_advisory_xact_lock(files.BACKUP_LOCK))
            ).scalar_one()
            open_ones = other.execute(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()"
                    " AND pid <> pg_backend_pid() AND xact_start IS NOT NULL"
                )
            ).scalar_one()
            assert open_ones == 0
        checked.append(step)

    def checked_append(upload: files.Upload, data: bytes) -> None:
        check("received")
        append(upload, data)

    def checked_convert(*paths: Path) -> tuple[int, int]:
        check("converted")
        return convert(*paths)

    db.rollback()
    monkeypatch.setattr(files.Upload, "append", checked_append)
    monkeypatch.setattr(photos, "convert", checked_convert)

    assert add(client, f"/api/cars/{car.id}/photos").status_code == 201
    assert checked == ["received", "converted"]


def test_other_changes_do_not_wait_for_the_lock_of_the_user(
    client: TestClient, db: Session, owner: User, car: Car
) -> None:
    """Adding a record only looks whether the user is there. Only another upload waits."""
    lock_user(db, owner.id)
    db.execute(text("SET LOCAL lock_timeout = '1s'"))

    with ThreadPoolExecutor(1) as pool:
        added = pool.submit(
            client.post, "/api/cars", json={"year": 2015, "make": "Mazda", "model": "3"}
        )
        assert added.result(timeout=10).status_code == 201
    db.rollback()


def test_many_uploads_and_deletions_of_one_car(
    client: TestClient, db: Session, car: Car, expense: Expense, files_dir: Path
) -> None:
    """Whatever order they come in, nothing fails or waits forever, and every row has its file."""

    def add_and_delete(number: int) -> list[int]:
        path = f"/api/expenses/{expense.id}/files" if number % 2 else f"/api/cars/{car.id}/photos"
        added = add(client, path)
        answers = [added.status_code]
        if number % 3 == 0:
            answers.append(client.delete(f"/api/files/{added.json()['id']}").status_code)
        return answers

    with ThreadPoolExecutor(4) as pool:
        answers = list(pool.map(add_and_delete, range(12), timeout=60))

    assert {tuple(answer) for answer in answers} == {(201,), (201, 204)}
    assert rows(db) == 8
    there = on_disk(files_dir)
    for name in db.scalars(select(StoredFile.stored_name)):
        assert f"stored/{name}" in there and f"stored/{name}.small" in there
