"""Adding, reading and deleting files through the API. The rules are in docs/domain.md."""

import hashlib
import logging
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import event, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import files, photo_worker, photos
from app.config import get_settings
from app.db import get_engine
from app.main import create_app
from app.models import Car, Expense, Stage, StoredFile, User
from tests.conftest import ORIGIN
from tests.factories import make_car, make_expense, make_user
from tests.pictures import (
    PDF,
    PHOTO,
    SECRET,
    add,
    build_file,
    new_key,
    on_disk,
    open_gate,
    opened,
    phone_details,
    saved,
    two_colors,
)

CLOSED = {"detail": "Adding files is off until backups with files are proven to restore."}
NOT_FOUND = {"detail": "Not found"}


@pytest.fixture(autouse=True)
def gate(status_dir: Path) -> None:
    open_gate(status_dir)


@pytest.fixture(autouse=True)
def nothing_private_in_logs(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> Iterator[None]:
    caplog.set_level(logging.DEBUG)
    yield
    out, err = capfd.readouterr()
    assert SECRET not in caplog.text + out + err


@pytest.fixture
def car(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.REPAIR)


@pytest.fixture
def expense(db: Session, car: Car) -> Expense:
    return make_expense(db, car)


def rows(db: Session) -> int:
    db.rollback()
    return db.execute(select(func.count()).select_from(StoredFile)).scalar_one()


def nothing_kept(db: Session, files_dir: Path) -> bool:
    return rows(db) == 0 and on_disk(files_dir) == []


# Adding


def test_a_photo_of_an_expense(
    client: TestClient, db: Session, expense: Expense, files_dir: Path
) -> None:
    content = saved(two_colors((600, 300)), exif=phone_details())

    response = add(
        client, f"/api/expenses/{expense.id}/files", content, f"{SECRET}%20caf%C3%A9.JPG"
    )

    assert response.status_code == 201
    answer = response.json()
    assert answer == {
        "id": answer["id"],
        "media_type": "image/jpeg",
        "size_bytes": answer["size_bytes"],
        "width": 300,
        "height": 600,
        "original_name": f"{SECRET} café.JPG",
        "created_at": answer["created_at"],
    }
    row = db.scalar(select(StoredFile))
    assert row is not None
    assert on_disk(files_dir) == [f"stored/{row.stored_name}", f"stored/{row.stored_name}.small"]
    for path, size, sha256 in [
        (files.stored_path(row.stored_name), row.size_bytes, row.sha256),
        (files.stored_path(row.stored_name, small=True), row.small_size_bytes, row.small_sha256),
    ]:
        written = path.read_bytes()
        assert (len(written), hashlib.sha256(written).hexdigest()) == (size, sha256)
        assert path.stat().st_mode & 0o777 == 0o644
        assert SECRET.encode() not in written

    photo = client.get(f"/api/files/{answer['id']}")
    small = client.get(f"/api/files/{answer['id']}/small")
    assert (opened(photo.content).size, opened(small.content).size) == ((300, 600), (240, 480))


def test_a_pdf_is_kept_byte_for_byte(client: TestClient, expense: Expense) -> None:
    added = add(client, f"/api/expenses/{expense.id}/files", PDF, "Invoice 12.pdf")

    assert added.status_code == 201
    assert added.json()["media_type"] == "application/pdf"
    assert added.json()["width"] is None
    path = f"/api/files/{added.json()['id']}"
    assert client.get(path).content == PDF
    assert (client.get(f"{path}/small").status_code, client.get(f"{path}/small").json()) == (
        404,
        NOT_FOUND,
    )


@pytest.mark.parametrize("stage", list(Stage))
def test_a_car_takes_photos_in_every_stage(
    client: TestClient, db: Session, owner: User, stage: Stage
) -> None:
    car = make_car(db, owner, stage)
    first = add(client, f"/api/cars/{car.id}/photos").json()
    second = add(client, f"/api/cars/{car.id}/photos").json()

    assert client.get(f"/api/cars/{car.id}/photos").json() == {
        "photos": [first, second],
        "can_add": True,
    }


def test_a_car_takes_no_pdf(client: TestClient, db: Session, car: Car, files_dir: Path) -> None:
    response = add(client, f"/api/cars/{car.id}/photos", PDF)

    assert response.status_code == 422
    assert response.json() == {"detail": "This is not a JPEG, PNG, WebP or HEIC photo."}
    assert nothing_kept(db, files_dir)


def test_the_files_of_the_expenses(client: TestClient, db: Session, car: Car) -> None:
    first, second = make_expense(db, car), make_expense(db, car)
    pdf = add(client, f"/api/expenses/{first.id}/files", PDF).json()
    photo = add(client, f"/api/expenses/{first.id}/files").json()
    assert (pdf["original_name"], photo["original_name"]) == ("document", "photo")

    answer = client.get(f"/api/cars/{car.id}/expenses").json()

    assert answer["can_add_files"] is True
    assert {e["id"]: e["files"] for e in answer["expenses"]} == {
        first.id: [pdf, photo],
        second.id: [],
    }
    changed = client.patch(f"/api/expenses/{first.id}", json={"amount_cents": 5})
    assert changed.json()["files"] == [pdf, photo]
    created = client.post(
        f"/api/cars/{car.id}/expenses", json={"category": "parts", "amount_cents": 5}
    )
    assert created.json()["files"] == []


def test_the_list_of_expenses_takes_one_more_query(
    client: TestClient, db: Session, car: Car
) -> None:
    for _ in range(3):
        add(client, f"/api/expenses/{make_expense(db, car).id}/files", PDF)
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    try:
        assert client.get(f"/api/cars/{car.id}/expenses").status_code == 200
    finally:
        event.remove(get_engine(), "before_cursor_execute", record)

    reads = [sql for sql in statements if "sessions" not in sql]
    assert [re.findall(r"FROM (\w+)", sql)[0] for sql in reads] == ["cars", "expenses", "files"]
    assert not [sql for sql in reads if "FOR " in sql or "advisory" in sql]


# What the table refuses


@pytest.mark.parametrize(
    ("fields", "constraint"),
    [
        ({}, "one_parent"),
        ({"car": True, "expense": True}, "one_parent"),
        ({"expense": True, "media_type": "text/html"}, "media_type_known"),
        (
            {
                "car": True,
                "media_type": "application/pdf",
                "small_size_bytes": None,
                "small_sha256": None,
                "width": None,
                "height": None,
            },
            "car_has_photos",
        ),
        ({"car": True, "small_sha256": None}, "photo_has_small"),
        ({"expense": True, "media_type": "application/pdf"}, "photo_has_small"),
        ({"car": True, "size_bytes": 0}, "size_positive"),
        ({"car": True, "small_size_bytes": 0}, "small_size_positive"),
        ({"car": True, "height": 0}, "photo_size_positive"),
        ({"car": True, "stored_name": "../../etc/passwd"}, "stored_name_format"),
        ({"car": True, "original_name": ""}, "original_name_length"),
        ({"car": True, "original_name": "x" * 201}, "original_name_length"),
    ],
)
def test_the_table_only_takes_a_whole_file(
    db: Session, owner: User, expense: Expense, fields: dict[str, Any], constraint: str
) -> None:
    parents = {"car_id": expense.car_id} if fields.pop("car", False) else {}
    parents |= {"expense_id": expense.id} if fields.pop("expense", False) else {}
    db.add(build_file(owner, **parents, **fields))

    with pytest.raises(IntegrityError, match=f"ck_files_{constraint}"):
        db.flush()


# What is refused


@pytest.mark.parametrize(
    "content",
    [
        b"<!DOCTYPE html><script>alert(1)</script>",
        b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>',
        b"#!/bin/sh\necho hello\n",
        b"%PDF-1.7\nwithout an end",
        b"%PDF-1.7\n%%EOF" + b" " * 3000,
        b" %PDF-1.7\n%%EOF",
        PHOTO[: len(PHOTO) // 2],
        b"",
        saved(Image.new("1", (10_001, 5_000)), "PNG"),
        saved(two_colors(), "GIF"),
    ],
    ids=[
        "html",
        "svg",
        "script",
        "pdf cut",
        "pdf end",
        "pdf start",
        "cut",
        "empty",
        "pixels",
        "gif",
    ],
)
@pytest.mark.parametrize("name", ["receipt.jpg", "receipt.pdf"])
def test_anything_else_is_refused_and_not_kept(
    client: TestClient, db: Session, expense: Expense, files_dir: Path, content: bytes, name: str
) -> None:
    kind = "image/jpeg" if name.endswith("jpg") else "application/pdf"

    response = add(
        client, f"/api/expenses/{expense.id}/files", content, name, **{"Content-Type": kind}
    )

    assert response.status_code == 422
    assert isinstance(response.json()["detail"], str)
    assert nothing_kept(db, files_dir)


def in_parts(content: bytes) -> Iterator[bytes]:
    """Sent without a Content-Length."""
    for start in range(0, len(content), 50_000):
        yield content[start : start + 50_000]


def test_too_large(
    client: TestClient,
    db: Session,
    expense: Expense,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files, "MAX_UPLOAD_BYTES", 2 * 1024**2)
    path = f"/api/expenses/{expense.id}/files"
    exact = b"%PDF-" + b" " * (2 * 1024**2 - 10) + b"%%EOF"
    over = exact + b"\n"

    for response in [
        add(client, path, over),
        add(client, path, in_parts(over)),
        add(client, path, in_parts(over), **{"Content-Length": "10"}),
        # Refused before the body, so it does not matter what comes.
        add(client, path, in_parts(PDF), **{"Content-Length": str(len(over))}),
    ]:
        assert response.status_code == 413
        assert response.json() == {"detail": "This file is larger than 2 MB."}
    assert nothing_kept(db, files_dir)

    for content in [exact, in_parts(exact)]:
        assert add(client, path, content).status_code == 201


def test_the_limits_are_those_of_the_rules() -> None:
    assert files.MAX_UPLOAD_BYTES == 20 * 1024**2
    assert (files.MAX_EXPENSE_FILES, files.MAX_CAR_PHOTOS) == (10, 60)
    assert (files.MAX_USER_BYTES, files.MIN_FREE_BYTES) == (5 * 1024**3, 2 * 1024**3)
    assert (photo_worker.MAX_PIXELS, photo_worker.MAX_WEBP_PIXELS) == (50_000_000, 25_000_000)
    # Within the 60 seconds of nginx.
    assert photos.WAIT_SECONDS + photos.CONVERT_SECONDS <= 50


def test_the_most_files(
    client: TestClient, db: Session, car: Car, expense: Expense, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(files, "MAX_EXPENSE_FILES", 2)
    monkeypatch.setattr(files, "MAX_CAR_PHOTOS", 1)
    for path, count, message in [
        (f"/api/expenses/{expense.id}/files", 2, "An expense has at most 2 files."),
        (f"/api/cars/{car.id}/photos", 1, "A car has at most 1 photos."),
    ]:
        for _ in range(count):
            last = f"{path}/{new_key()}"
            assert add(client, last).status_code == 201

        refused = add(client, path)

        assert (refused.status_code, refused.json()) == (409, {"detail": message})
        # The last one can still be sent again.
        assert add(client, last).status_code == 200
    # Another one of the same car has room.
    assert add(client, f"/api/expenses/{make_expense(db, car).id}/files").status_code == 201


def test_all_files_of_a_user_together(
    client: TestClient, db: Session, car: Car, expense: Expense, monkeypatch: pytest.MonkeyPatch
) -> None:
    other = make_expense(db, make_car(db, make_user(db), Stage.REPAIR))
    db.add(
        StoredFile(
            user_id=other.car.user_id,
            expense_id=other.id,
            key="00000000-0000-4000-8000-000000000001",
            stored_name="0" * 32,
            media_type="application/pdf",
            size_bytes=10_000,
            sha256="0" * 64,
            original_name="theirs",
        )
    )
    db.commit()
    photo = add(client, f"/api/cars/{car.id}/photos").json()
    row = db.get_one(StoredFile, photo["id"])
    # The small version counts too, and the files of someone else do not.
    used = row.size_bytes + (row.small_size_bytes or 0)
    monkeypatch.setattr(files, "MAX_USER_BYTES", used + len(PDF))
    path = f"/api/expenses/{expense.id}/files"

    assert add(client, path, PDF + b"\n").status_code == 409
    assert add(client, path, PDF).status_code == 201
    assert add(client, path, PDF).status_code == 409


def test_too_little_disk_space(
    client: TestClient,
    db: Session,
    car: Car,
    files_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Checked before the body, while it is written, and before the row is saved."""
    for enough in range(3):
        free = iter([files.MIN_FREE_BYTES] * enough + [files.MIN_FREE_BYTES - 1] * 9)
        with monkeypatch.context() as patch:
            patch.setattr(files, "free_bytes", lambda free=free: next(free))
            response = add(client, f"/api/cars/{car.id}/photos")

        assert response.status_code == 409
        assert "almost full" in response.json()["detail"]
        assert nothing_kept(db, files_dir)


# The gate


@pytest.mark.parametrize("missing", ["last-backup", "last-restore-test", "files-restore-proof"])
def test_the_gate_is_closed_without_each_proof(
    client: TestClient,
    db: Session,
    car: Car,
    expense: Expense,
    status_dir: Path,
    files_dir: Path,
    missing: str,
) -> None:
    photo = add(client, f"/api/cars/{car.id}/photos").json()
    key = new_key()
    pdf = add(client, f"/api/expenses/{expense.id}/files/{key}", PDF).json()
    before = on_disk(files_dir)
    (status_dir / missing).unlink()

    for path in [f"/api/cars/{car.id}/photos", f"/api/expenses/{expense.id}/files"]:
        refused = add(client, path)
        assert (refused.status_code, refused.json()) == (409, CLOSED)
    assert on_disk(files_dir) == before

    # Everything else works, also sending one again that was saved.
    assert add(client, f"/api/expenses/{expense.id}/files/{key}", PDF).json() == pdf
    assert client.get(f"/api/cars/{car.id}/photos").json() == {"photos": [photo], "can_add": False}
    expenses = client.get(f"/api/cars/{car.id}/expenses").json()
    assert expenses["can_add_files"] is False
    assert expenses["expenses"][0]["files"] == [pdf]
    for file in (photo, pdf):
        assert client.get(f"/api/files/{file['id']}").status_code == 200
        assert client.delete(f"/api/files/{file['id']}").status_code == 204
    assert nothing_kept(db, files_dir)


def test_development_needs_no_proof(
    client: TestClient, car: Car, expense: Expense, status_dir: Path
) -> None:
    for file in status_dir.iterdir():
        file.unlink()
    app = create_app(get_settings().model_copy(update={"app_env": "development"}))
    with TestClient(
        app, base_url=ORIGIN, headers={"Origin": ORIGIN}, cookies=client.cookies
    ) as dev_client:
        assert add(dev_client, f"/api/cars/{car.id}/photos").status_code == 201
        assert dev_client.get(f"/api/cars/{car.id}/photos").json()["can_add"] is True


# Who may


def every_address(car: int, expense: int, file: int) -> list[tuple[str, str]]:
    return [
        ("PUT", f"/api/expenses/{expense}/files/{new_key()}"),
        ("PUT", f"/api/cars/{car}/photos/{new_key()}"),
        ("GET", f"/api/cars/{car}/photos"),
        ("GET", f"/api/files/{file}"),
        ("GET", f"/api/files/{file}/small"),
        ("DELETE", f"/api/files/{file}"),
    ]


@pytest.fixture
def body_not_read(monkeypatch: pytest.MonkeyPatch) -> None:
    async def receive(*_: object) -> None:
        raise AssertionError("The body was read")

    monkeypatch.setattr("app.api.files.receive", receive)


@pytest.mark.usefixtures("body_not_read")
def test_another_users_are_the_same_as_none(
    client: TestClient, db: Session, owner: User, files_dir: Path
) -> None:
    their_car = make_car(db, make_user(db), Stage.REPAIR)
    their_expense = make_expense(db, their_car)
    row = StoredFile(
        user_id=their_car.user_id,
        car_id=their_car.id,
        key=new_key(),
        stored_name="1" * 32,
        media_type="image/jpeg",
        size_bytes=1,
        sha256="1" * 64,
        small_size_bytes=1,
        small_sha256="1" * 64,
        width=1,
        height=1,
        original_name=SECRET,
    )
    db.add(row)
    db.commit()

    for ids in [(their_car.id, their_expense.id, row.id), (999_999, 999_999, 999_999)]:
        for method, path in every_address(*ids):
            response = client.request(method, path, content=PHOTO if method == "PUT" else None)
            assert (response.status_code, response.json()) == (404, NOT_FOUND), path
    assert rows(db) == 1


@pytest.mark.usefixtures("body_not_read")
def test_without_a_login_or_from_elsewhere(
    client: TestClient, db: Session, car: Car, expense: Expense, monkeypatch: pytest.MonkeyPatch
) -> None:
    addresses = every_address(car.id, expense.id, 1)
    for method, path in addresses:
        if method != "GET":
            elsewhere = client.request(method, path, headers={"Origin": "https://evil.example"})
            assert elsewhere.status_code == 403
    client.cookies.clear()
    for method, path in addresses:
        assert client.request(method, path).status_code == 401


@pytest.mark.usefixtures("body_not_read")
def test_what_is_refused_before_the_body(
    client: TestClient,
    car: Car,
    expense: Expense,
    status_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = f"/api/expenses/{expense.id}/files"
    with monkeypatch.context() as patch:
        patch.setattr(files, "MAX_EXPENSE_FILES", 0)
        assert add(client, path).status_code == 409
    with monkeypatch.context() as patch:
        patch.setattr(files, "MAX_USER_BYTES", 0)
        assert add(client, path).status_code == 409
    assert add(client, path, **{"Content-Length": "99999999999"}).status_code == 413
    assert client.put(f"{path}/not-a-key", content=PHOTO).status_code == 422
    (status_dir / "last-backup").unlink()
    assert add(client, path).json() == CLOSED


# The same key


def test_sending_a_file_again(
    client: TestClient, db: Session, car: Car, expense: Expense, files_dir: Path
) -> None:
    path = f"/api/expenses/{expense.id}/files/{new_key()}"
    first = add(client, path, PDF, "a.pdf")
    before = on_disk(files_dir)

    again = add(client, path, PHOTO, "b.jpg")

    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json() == first.json()
    assert (rows(db), on_disk(files_dir)) == (1, before)

    key = path.rsplit("/", 1)[-1]
    for other in [
        f"/api/expenses/{make_expense(db, car).id}/files/{key}",
        f"/api/cars/{car.id}/photos/{key}",
    ]:
        refused = add(client, other)
        assert refused.status_code == 409
        assert "already used" in refused.json()["detail"]
    assert (rows(db), on_disk(files_dir)) == (1, before)


def test_two_users_can_have_the_same_key(client: TestClient, db: Session, expense: Expense) -> None:
    key = new_key()
    assert add(client, f"/api/expenses/{expense.id}/files/{key}", PDF).status_code == 201
    other = make_user(db)
    their_car = make_car(db, other, Stage.REPAIR)
    login = {"email": other.email, "password": "correct horse battery"}
    assert client.post("/api/auth/login", json=login).status_code == 200

    assert add(client, f"/api/cars/{their_car.id}/photos/{key}").status_code == 201


# Reading


HEADERS = {
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "private, no-cache",
}


def test_the_headers_of_a_file(client: TestClient, expense: Expense) -> None:
    path = f"/api/expenses/{expense.id}/files"
    photo = add(client, path, PHOTO, "Bumper%20%22front%22.PNG").json()["id"]
    pdf = add(client, path, PDF, "Rechnung%20%E2%82%AC.html").json()["id"]

    for address, media_type, disposition in [
        (f"/api/files/{photo}", "image/jpeg", "inline; filename*=UTF-8''Bumper%20%22front%22.jpg"),
        (
            f"/api/files/{photo}/small",
            "image/jpeg",
            "inline; filename*=UTF-8''Bumper%20%22front%22.jpg",
        ),
        (
            f"/api/files/{pdf}",
            "application/pdf",
            "attachment; filename*=UTF-8''Rechnung%20%E2%82%AC.html.pdf",
        ),
    ]:
        response = client.get(address)

        assert response.status_code == 200
        headers = response.headers
        assert HEADERS.items() <= dict(headers).items()
        assert headers["content-type"] == media_type
        assert headers["content-disposition"] == disposition
        assert headers["etag"] == f'"{hashlib.sha256(response.content).hexdigest()}"'

        for known in [headers["etag"], f'"x", W/{headers["etag"]}', "*"]:
            unchanged = client.get(address, headers={"If-None-Match": known})
            assert (unchanged.status_code, unchanged.content) == (304, b"")
            assert HEADERS.items() <= dict(unchanged.headers).items()
        assert client.get(address, headers={"If-None-Match": '"x"'}).status_code == 200

    # A browser that has it still has to be logged in.
    known = client.get(f"/api/files/{photo}").headers["etag"]
    client.cookies.clear()
    assert client.get(f"/api/files/{photo}", headers={"If-None-Match": known}).status_code == 401


@pytest.mark.parametrize(
    ("sent", "kept"),
    [
        ("..%2F..%2Fetc%2Fpasswd", "passwd"),
        ("C%3A%5CUsers%5Cme%5Cscan.pdf", "scan.pdf"),
        ("a%0D%0ASet-Cookie%3A%20x%00.pdf", "a Set-Cookie: x.pdf"),
        ("invoice%E2%80%AEfdp.exe", "invoicefdp.exe"),
        ("e%CC%81.pdf", "é.pdf"),
        ("%20%20.hidden%20%20", "hidden"),
        ("x" * 300, "x" * 200),
        ("%FF%FE", "document"),
        ("..", "document"),
        ("%20", "document"),
    ],
)
def test_the_name_is_made_safe(client: TestClient, expense: Expense, sent: str, kept: str) -> None:
    added = add(client, f"/api/expenses/{expense.id}/files", PDF, sent)

    assert added.json()["original_name"] == kept
    header = client.get(f"/api/files/{added.json()['id']}").headers["content-disposition"]
    assert re.fullmatch(r"attachment; filename\*=UTF-8''[\w.%~-]+\.pdf", header)


def test_a_file_that_is_missing_on_disk(
    client: TestClient, db: Session, car: Car, caplog: pytest.LogCaptureFixture
) -> None:
    photo = add(client, f"/api/cars/{car.id}/photos", name=SECRET).json()["id"]
    row = db.get_one(StoredFile, photo)
    files.stored_path(row.stored_name).unlink()

    response = client.get(f"/api/files/{photo}")

    assert (response.status_code, response.json()) == (404, NOT_FOUND)
    assert ("ERROR", f"File {photo} is missing on disk") in [
        (record.levelname, record.getMessage()) for record in caplog.records
    ]
    assert client.get(f"/api/files/{photo}/small").status_code == 200
    # It can still be deleted.
    assert client.delete(f"/api/files/{photo}").status_code == 204


# Deleting


def test_deleting_one_file(
    client: TestClient, db: Session, car: Car, expense: Expense, files_dir: Path
) -> None:
    kept = add(client, f"/api/cars/{car.id}/photos").json()["id"]
    before = on_disk(files_dir)
    for path in [f"/api/cars/{car.id}/photos", f"/api/expenses/{expense.id}/files"]:
        gone = add(client, path).json()["id"]

        assert client.delete(f"/api/files/{gone}").status_code == 204

        assert on_disk(files_dir) == before
        assert client.get(f"/api/files/{gone}").status_code == 404
        assert client.delete(f"/api/files/{gone}").status_code == 404
    assert client.get(f"/api/files/{kept}").status_code == 200


def test_an_expense_with_files_is_not_deleted_by_accident(
    client: TestClient, db: Session, car: Car, expense: Expense, files_dir: Path
) -> None:
    path = f"/api/expenses/{expense.id}"
    photo = add(client, f"/api/cars/{car.id}/photos").json()["id"]
    left = on_disk(files_dir)
    add(client, f"{path}/files", PDF)
    for query, count in [("", "1 file"), ("?with_files=false", "2 files")]:
        refused = client.delete(path + query)
        assert refused.status_code == 409
        assert refused.json() == {
            "detail": f"This expense has {count}. Deleting it deletes them for good."
        }
        add(client, f"{path}/files")
    assert rows(db) == 4

    assert client.delete(f"{path}?with_files=true").status_code == 204

    assert on_disk(files_dir) == left
    assert [row.id for row in db.scalars(select(StoredFile))] == [photo]


def test_deleting_a_car_with_its_files(
    client: TestClient, db: Session, owner: User, car: Car, expense: Expense, files_dir: Path
) -> None:
    other = make_car(db, owner, Stage.REPAIR)
    add(client, f"/api/cars/{other.id}/photos")
    left = on_disk(files_dir)
    add(client, f"/api/cars/{car.id}/photos")
    add(client, f"/api/expenses/{expense.id}/files", PDF)
    add(client, f"/api/expenses/{make_expense(db, car).id}/files")
    assert client.get(f"/api/cars/{car.id}/deletion").json()["files"] == 3
    assert client.get(f"/api/cars/{other.id}/deletion").json()["files"] == 1

    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    assert on_disk(files_dir) == left
    assert rows(db) == 1


def test_all_data_lists_the_files_without_how_they_are_stored(
    client: TestClient, db: Session, expense: Expense
) -> None:
    added = add(client, f"/api/expenses/{expense.id}/files", PDF, f"{SECRET}.pdf").json()
    row = db.get_one(StoredFile, added["id"])

    text = client.get("/api/export/data.json")

    assert text.json()["files"] == [
        {
            "id": row.id,
            "expense_id": expense.id,
            "car_id": None,
            "media_type": "application/pdf",
            "size_bytes": len(PDF),
            "sha256": row.sha256,
            "small_size_bytes": None,
            "small_sha256": None,
            "width": None,
            "height": None,
            "original_name": f"{SECRET}.pdf",
            "created_at": added["created_at"].replace("Z", "+00:00"),
        }
    ]
    assert row.stored_name not in text.text and str(row.key) not in text.text
