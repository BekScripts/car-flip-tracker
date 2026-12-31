"""When adding or deleting a file goes wrong halfway, and the cleanup of what is left behind."""

import os
import signal
import sys
import time
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app import cli, files, photos
from app.db import get_engine, get_sessionmaker
from app.main import app
from app.models import Car, Expense, Stage, StoredFile, User
from tests.conftest import ORIGIN
from tests.factories import make_car, make_expense
from tests.pictures import PDF, PHOTO, add, build_file, new_key, on_disk, open_gate


@pytest.fixture(autouse=True)
def gate(status_dir: Path) -> None:
    open_gate(status_dir)


@pytest.fixture
def sender(client: TestClient, owner: User) -> Iterator[TestClient]:
    """The owner's client, answering 500 instead of raising."""
    with TestClient(
        app,
        base_url=ORIGIN,
        headers={"Origin": ORIGIN},
        cookies=client.cookies,
        raise_server_exceptions=False,
    ) as test_client:
        yield test_client


@pytest.fixture
def car(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.REPAIR)


@pytest.fixture
def expense(db: Session, car: Car) -> Expense:
    return make_expense(db, car)


def rows(db: Session) -> int:
    db.rollback()
    return db.execute(select(func.count()).select_from(StoredFile)).scalar_one()


def make_old(files_dir: Path) -> None:
    """As if everything was written more than an hour ago."""
    long_ago = time.time() - files.LEFTOVER_SECONDS - 60
    for path in files_dir.rglob("*"):
        if path.is_file():
            os.utime(path, (long_ago, long_ago))


def clean(remove: int | None = None) -> str:
    """What the command says, on a connection of its own."""
    with get_sessionmaker()() as other:
        try:
            return files.clean_files(other, remove)
        except files.NotCleaned as exc:
            return str(exc)


def lost_connection(*_: Any, **__: Any) -> None:
    raise OperationalError("COMMIT", None, Exception("The connection was lost"))


# Adding


def failing(name: str) -> Callable[..., Any]:
    def fail(*_: Any, **__: Any) -> None:
        raise OSError(5, "Input/output error", name)

    return fail


@pytest.mark.parametrize(
    ("step", "content"),
    [
        ("app.files.Upload.append", PDF),
        ("app.files.Upload.media_type", PDF),
        ("app.photos.subprocess.run", PHOTO),
        ("app.files.Upload._flush", PHOTO),
        ("app.files.os.rename", PDF),
        ("app.files.os.fsync", PHOTO),
        ("app.files.hold_for_saving", PHOTO),
        ("app.api.files.lock_user", PHOTO),
        ("app.files.check_stored", PHOTO),
        ("sqlalchemy.orm.Session.flush", PHOTO),
    ],
)
def test_a_step_that_fails_leaves_nothing(
    sender: TestClient,
    db: Session,
    expense: Expense,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    step: str,
    content: bytes,
) -> None:
    path = f"/api/expenses/{expense.id}/files/{new_key()}"
    with monkeypatch.context() as patch:
        patch.setattr(step, failing(step))
        assert add(sender, path, content).status_code == 500

    assert (rows(db), on_disk(files_dir)) == (0, [])
    # Nothing is still held or taken, so the same one works now.
    assert add(sender, path, content).status_code == 201


def test_the_second_file_of_a_photo_cannot_be_moved(
    sender: TestClient,
    db: Session,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rename = os.rename

    def only_the_first(source: Path, target: Path) -> None:
        if target.name.endswith(files.SMALL):
            raise OSError(28, "No space left on device")
        rename(source, target)

    monkeypatch.setattr("app.files.os.rename", only_the_first)

    assert add(sender, f"/api/cars/{car.id}/photos").status_code == 500
    assert (rows(db), on_disk(files_dir)) == (0, [])


@pytest.mark.parametrize("saved", [True, False])
def test_an_unknown_commit_removes_nothing(
    sender: TestClient,
    db: Session,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    saved: bool,
) -> None:
    """The connection is lost while saving. Only the database knows whether the row is there."""
    commit = Session.commit
    path = f"/api/cars/{car.id}/photos/{new_key()}"

    def lose_connection(session: Session) -> None:
        if any(isinstance(row, StoredFile) for row in session.identity_map.values()):
            if saved:
                commit(session)
            lost_connection()
        commit(session)

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", lose_connection)
        assert add(sender, path).status_code == 500

    left = on_disk(files_dir)
    assert (rows(db), len(left)) == (int(saved), 2)
    # Sending it again finds the row, or adds it.
    assert add(sender, path).status_code == (200 if saved else 201)
    assert rows(db) == 1
    make_old(files_dir)
    clean()
    row = db.scalar(select(StoredFile))
    assert row is not None
    assert on_disk(files_dir) == [f"stored/{row.stored_name}", f"stored/{row.stored_name}.small"]


def test_the_expense_is_deleted_while_its_photo_is_converted(
    sender: TestClient,
    db: Session,
    expense: Expense,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    convert = photos.convert

    def delete_first(*paths: Path) -> tuple[int, int]:
        assert sender.delete(f"/api/expenses/{expense.id}").status_code == 204
        return convert(*paths)

    monkeypatch.setattr(photos, "convert", delete_first)

    response = add(sender, f"/api/expenses/{expense.id}/files")

    assert (response.status_code, response.json()) == (404, {"detail": "Not found"})
    assert (rows(db), on_disk(files_dir)) == (0, [])


@pytest.mark.parametrize(
    "program",
    [
        f"import os; os.kill(os.getpid(), {int(signal.SIGKILL)})",
        "raise MemoryError",
        "import time; time.sleep(60)",
    ],
    ids=["killed", "memory", "too long"],
)
def test_the_app_goes_on_after_a_conversion_that_dies(
    sender: TestClient,
    db: Session,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    program: str,
) -> None:
    path = f"/api/cars/{car.id}/photos/{new_key()}"
    with monkeypatch.context() as patch:
        patch.setattr(photos, "WORKER", (sys.executable, "-c", program))
        patch.setattr(photos, "CONVERT_SECONDS", 1)
        assert add(sender, path).status_code == 422
    assert (rows(db), on_disk(files_dir)) == (0, [])

    assert add(sender, path).status_code == 201


def test_busy_is_a_503_that_says_when_to_try_again(
    sender: TestClient,
    db: Session,
    car: Car,
    expense: Expense,
    files_dir: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = f"/api/cars/{car.id}/photos"
    monkeypatch.setattr(photos, "WAIT_SECONDS", 0.2)
    with photos._slot:
        busy = add(sender, path)
        # A PDF is not converted, so it does not wait.
        assert add(sender, f"/api/expenses/{expense.id}/files", PDF).status_code == 201
    meminfo = tmp_path / "meminfo"
    meminfo.write_text("MemAvailable: 1000 kB\n")
    with monkeypatch.context() as patch:
        patch.setattr(photos, "MEMINFO", meminfo)
        no_memory = add(sender, path)

    for response in (busy, no_memory):
        assert (response.status_code, response.headers["retry-after"]) == (503, "20")
    assert (rows(db), len(on_disk(files_dir))) == (1, 1)
    assert add(sender, path).status_code == 201


# Deleting


@pytest.mark.parametrize("deleted", [True, False])
@pytest.mark.parametrize("what", ["file", "expense", "car"])
def test_a_deletion_that_is_not_known_to_be_saved_removes_nothing(
    sender: TestClient,
    db: Session,
    expense: Expense,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    what: str,
    deleted: bool,
) -> None:
    file = add(sender, f"/api/expenses/{expense.id}/files").json()["id"]
    path = {
        "file": f"/api/files/{file}",
        "expense": f"/api/expenses/{expense.id}?with_files=true",
        "car": f"/api/cars/{expense.car_id}",
    }[what]
    before = on_disk(files_dir)
    commit = Session.commit

    def lose_connection(session: Session) -> None:
        # The deletion, and not the login's.
        if session.deleted or session.identity_map.values() and session.in_transaction():
            if deleted:
                commit(session)
            lost_connection()
        commit(session)

    with monkeypatch.context() as patch:
        patch.setattr(Session, "commit", lose_connection)
        assert sender.delete(path).status_code == 500

    assert (rows(db), on_disk(files_dir)) == (int(not deleted), before)


def test_a_removal_that_fails_does_not_fail_the_deletion(
    sender: TestClient,
    db: Session,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    file = add(sender, f"/api/cars/{car.id}/photos").json()["id"]
    with monkeypatch.context() as patch:
        patch.setattr("app.files._unlink", failing("unlink"))
        assert sender.delete(f"/api/files/{file}").status_code == 204

    assert (rows(db), len(on_disk(files_dir))) == (0, 2)


# Beside a backup, which holds the lock shared


@pytest.fixture
def backup() -> Iterator[Connection]:
    # Not a session, which would give its connection to the app after each transaction.
    with get_engine().connect() as other:
        other.execute(select(func.pg_advisory_lock_shared(files.BACKUP_LOCK)))
        other.commit()
        yield other
        other.execute(select(func.pg_advisory_unlock_all()))
        other.commit()


def test_beside_a_backup(
    sender: TestClient, db: Session, car: Car, expense: Expense, files_dir: Path, backup: Connection
) -> None:
    kept = add(sender, f"/api/cars/{car.id}/photos")
    gone = add(sender, f"/api/expenses/{expense.id}/files")
    assert (kept.status_code, gone.status_code) == (201, 201)
    before = on_disk(files_dir)

    assert sender.delete(f"/api/files/{gone.json()['id']}").status_code == 204

    assert (rows(db), on_disk(files_dir)) == (1, before)
    make_old(files_dir)
    assert "busy" in clean()
    assert on_disk(files_dir) == before

    backup.execute(select(func.pg_advisory_unlock_all()))
    backup.commit()
    assert "Removed 2." in clean()
    assert len(on_disk(files_dir)) == 2
    assert sender.get(f"/api/files/{kept.json()['id']}").status_code == 200


# The cleanup


def leftovers(files_dir: Path, count: int) -> list[str]:
    folder = files_dir / "stored"
    folder.mkdir(exist_ok=True)
    names = [f"{number:032x}" for number in range(count)]
    for name in names:
        (folder / name).write_bytes(b"left")
    return names


def test_the_cleanup_only_removes_what_is_old_and_has_no_row(
    client: TestClient, db: Session, owner: User, car: Car, files_dir: Path
) -> None:
    add(client, f"/api/cars/{car.id}/photos")
    kept = on_disk(files_dir)
    leftovers(files_dir, 3)
    (files_dir / "stored" / "not-ours.txt").write_text("kept")
    (files_dir / "incoming" / "a.received").write_text("left")
    make_old(files_dir)
    (files_dir / "stored" / f"{9:032x}").write_bytes(b"new")
    (files_dir / "incoming" / "b.received").write_text("new")

    assert clean() == (
        "Removed 1 from unfinished uploads."
        " 1 rows, 1 of them with their file. 3 files have no row. Removed 3."
    )

    assert on_disk(files_dir) == sorted(
        [*kept, "incoming/b.received", f"stored/{9:032x}", "stored/not-ours.txt"]
    )


def test_the_cleanup_on_an_empty_table_only_empties_incoming(files_dir: Path) -> None:
    assert "0 files have no row. Removed 0." in clean()
    leftovers(files_dir, 2)
    files.folder("incoming")
    (files_dir / "incoming" / "a.photo").write_text("left")
    make_old(files_dir)

    # Also when a person gives the right number.
    for remove in (None, 2):
        assert "The table is empty" in clean(remove)

    assert len(on_disk(files_dir)) == 2


def test_many_files_without_a_row_need_their_exact_number(
    db: Session, owner: User, car: Car, files_dir: Path
) -> None:
    # Its file is not there, as in a wrong database.
    db.add(build_file(owner, car_id=car.id))
    db.commit()
    leftovers(files_dir, 26)
    make_old(files_dir)
    said = clean()
    assert "1 rows, 0 of them with their file. 26 files have no row." in said
    assert "clean-files --remove 26" in said
    for wrong in (25, 27, 0, -1):
        assert f"That is not {wrong}." in clean(wrong)
    assert len(on_disk(files_dir)) == 26

    # One more since the number was shown.
    (files_dir / "stored" / f"{99:032x}").write_bytes(b"left")
    make_old(files_dir)
    assert "That is not 26." in clean(26)
    assert len(on_disk(files_dir)) == 27

    assert "Removed 27." in clean(27)
    assert on_disk(files_dir) == []


def test_up_to_25_files_need_no_number(db: Session, owner: User, car: Car, files_dir: Path) -> None:
    db.add(build_file(owner, car_id=car.id))
    db.commit()
    leftovers(files_dir, 25)
    make_old(files_dir)

    assert "Removed 25." in clean()
    assert on_disk(files_dir) == []


def test_the_command(
    db: Session,
    owner: User,
    car: Car,
    files_dir: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db.add(build_file(owner, car_id=car.id))
    db.commit()
    leftovers(files_dir, 26)
    make_old(files_dir)

    with pytest.raises(SystemExit, match="clean-files --remove 26"):
        cli.main(["clean-files"])
    cli.main(["clean-files", "--remove", "26"])
    assert "Removed 26." in capsys.readouterr().out

    # Before the volume was ever used.
    monkeypatch.setattr(files, "FILES_DIR", files_dir / "missing")
    cli.main(["clean-files"])

    with monkeypatch.context() as patch:
        patch.setattr(files, "_may_remove", lost_connection)
        with pytest.raises(SystemExit, match="could not read the table"):
            cli.main(["clean-files"])


# The cleanup beside an upload that takes so long that its files look old


def test_the_cleanup_comes_before_the_row_is_saved(
    sender: TestClient,
    db: Session,
    owner: User,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db.add(build_file(owner, car_id=car.id))
    db.commit()
    hold = files.hold_for_saving

    def clean_first(session: Session) -> None:
        make_old(files_dir)
        assert "Removed 2." in clean()
        hold(session)

    monkeypatch.setattr(files, "hold_for_saving", clean_first)

    response = add(sender, f"/api/cars/{car.id}/photos")

    assert (response.status_code, response.headers["retry-after"]) == (503, "1")
    assert (rows(db), on_disk(files_dir)) == (1, [])


def test_the_cleanup_comes_while_the_row_is_saved(
    sender: TestClient,
    db: Session,
    owner: User,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db.add(build_file(owner, car_id=car.id))
    db.commit()
    check = files.check_stored

    def clean_after(name: str, *, small: bool) -> None:
        check(name, small=small)
        make_old(files_dir)
        assert "busy" in clean()

    monkeypatch.setattr(files, "check_stored", clean_after)

    response = add(sender, f"/api/cars/{car.id}/photos")

    assert response.status_code == 201
    assert sender.get(f"/api/files/{response.json()['id']}").status_code == 200


@pytest.mark.parametrize("content", [PHOTO, PDF])
def test_the_cleanup_takes_a_file_that_is_still_received(
    sender: TestClient,
    db: Session,
    expense: Expense,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    content: bytes,
) -> None:
    media_type = files.Upload.media_type

    def clean_after(upload: files.Upload) -> Any:
        found = media_type(upload)
        make_old(files_dir)
        assert "Removed 1 from unfinished uploads." in clean()
        return found

    monkeypatch.setattr(files.Upload, "media_type", clean_after)

    assert add(sender, f"/api/expenses/{expense.id}/files", content).status_code == 503
    assert (rows(db), on_disk(files_dir)) == (0, [])
