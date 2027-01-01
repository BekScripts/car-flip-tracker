"""The dated notes of a car. The migration is tested in test_database.py, and a note beside deleting
its car in test_delete_race.py."""

import datetime as dt
import json
import logging
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.config import get_settings
from app.main import app
from app.models import Car, CarNote, Stage, User
from tests.conftest import ORIGIN, field_errors
from tests.factories import make_car, make_user
from tests.test_same_moment import at_once

# Made up, and in no other text, so it is easy to look for.
SECRET = "Smells of wintergreen"
LONG_AGO = "2026-01-01T12:00:00Z"
TRIES = 20


@pytest.fixture(autouse=True)
def no_note_in_logs(
    caplog: pytest.LogCaptureFixture, capfd: pytest.CaptureFixture[str]
) -> Iterator[None]:
    """The text of a note is in no log and nothing printed, in every test here."""
    caplog.set_level(logging.DEBUG)
    yield
    out, err = capfd.readouterr()
    assert SECRET not in caplog.text + out + err


@pytest.fixture
def car(db: Session, owner: User) -> Car:
    return make_car(db, owner, Stage.REPAIR)


@pytest.fixture
def racer(client: TestClient, owner: User) -> Iterator[TestClient]:
    """The owner's client, answering 500 instead of raising, so a failed request is seen."""
    with TestClient(
        app,
        base_url=ORIGIN,
        headers={"Origin": ORIGIN},
        cookies=client.cookies,
        raise_server_exceptions=False,
    ) as test_client:
        yield test_client


def send(client: TestClient, car: Car, body: Any, key: uuid.UUID | None = None) -> Response:
    return client.post(
        f"/api/cars/{car.id}/notes", json={"key": str(key or uuid.uuid4()), "body": body}
    )


def add(client: TestClient, car: Car, body: str) -> dict[str, Any]:
    response = send(client, car, body)
    assert response.status_code == 201, response.json()
    return response.json()


def change(client: TestClient, car: Car, note: dict[str, Any], body: Any) -> Response:
    return client.put(
        f"/api/cars/{car.id}/notes/{note['id']}",
        json={"body": body, "updated_at": note["updated_at"]},
    )


def delete(client: TestClient, car: Car, note: dict[str, Any]) -> Response:
    return client.delete(
        f"/api/cars/{car.id}/notes/{note['id']}", params={"updated_at": note["updated_at"]}
    )


def notes_of(client: TestClient, car: Car) -> list[dict[str, Any]]:
    response = client.get(f"/api/cars/{car.id}/notes")
    assert response.status_code == 200
    return response.json()["notes"]


def texts(client: TestClient, car: Car) -> list[str]:
    return [note["body"] for note in notes_of(client, car)]


# Adding, reading, changing and deleting


def test_add_change_and_delete(client: TestClient, car: Car) -> None:
    empty = client.get(f"/api/cars/{car.id}/notes").json()
    assert empty == {"time_zone": get_settings().app_timezone, "notes": []}

    before = dt.datetime.now(dt.UTC)
    first = add(client, car, "Called the seller\n\n  Two keys")
    assert set(first) == {"id", "body", "created_at", "updated_at"}
    assert first["body"] == "Called the seller\n\n  Two keys"
    assert first["created_at"] == first["updated_at"]
    created = dt.datetime.fromisoformat(first["created_at"])
    assert abs(created - before) < dt.timedelta(minutes=1)
    second = add(client, car, "New tires")
    assert notes_of(client, car) == [second, first]

    changed = change(client, car, first, "Called the seller twice")
    assert changed.status_code == 200
    assert changed.json()["created_at"] == first["created_at"]
    assert changed.json()["updated_at"] > first["updated_at"]
    # It keeps its place.
    assert notes_of(client, car) == [second, changed.json()]

    gone = delete(client, car, second)
    assert (gone.status_code, gone.content) == (204, b"")
    assert notes_of(client, car) == [changed.json()]


def test_newest_first_then_the_one_added_last(client: TestClient, db: Session, car: Car) -> None:
    moments = [dt.datetime(2026, 5, day, tzinfo=dt.UTC) for day in (2, 9, 2, 5)]
    for name, moment in zip("abcd", moments, strict=True):
        db.add(CarNote(car_id=car.id, key=uuid.uuid4(), body=name, created_at=moment))
        db.commit()

    assert texts(client, car) == ["b", "d", "c", "a"]


def test_the_time_cannot_be_chosen(client: TestClient, car: Car) -> None:
    body = {"key": str(uuid.uuid4()), "body": "Hello", "created_at": LONG_AGO}

    response = client.post(f"/api/cars/{car.id}/notes", json=body)

    assert list(field_errors(response)) == ["created_at"]
    assert notes_of(client, car) == []


# What is a note


@pytest.mark.parametrize(
    ("typed", "kept"),
    [
        ("a" * 4_000, "a" * 4_000),
        ("\N{AUTOMOBILE}" * 4_000, "\N{AUTOMOBILE}" * 4_000),
        (" \n" + "a" * 4_000 + "\r\n ", "a" * 4_000),
        ("a\r\n" * 1_999 + "aa", "a\n" * 1_999 + "aa"),
        ("one\r\ntwo\rthree\n\n  four", "one\ntwo\nthree\n\n  four"),
        ("<script>alert('hi')</script> & <b>", "<script>alert('hi')</script> & <b>"),
        ("=1+1", "=1+1"),
    ],
    ids=["4000", "emoji", "trimmed", "line breaks count once", "line breaks", "html", "formula"],
)
def test_text_is_kept_as_typed(client: TestClient, car: Car, typed: str, kept: str) -> None:
    note = add(client, car, typed)
    assert note["body"] == kept
    changed = change(client, car, note, f"{typed[:-1]} ")
    assert changed.status_code == 200
    assert texts(client, car) == [changed.json()["body"]]


@pytest.mark.parametrize(
    ("typed", "message"),
    [
        ("", "Required"),
        (" \r\n\t \N{NO-BREAK SPACE}", "Required"),
        (SECRET + "a" * (4_001 - len(SECRET)), "At most 4,000 characters. This has 4,001."),
        ("\N{AUTOMOBILE}" * 4_001, "At most 4,000 characters. This has 4,001."),
        (f"{SECRET}\0", "Has a character that cannot be saved"),
        (None, "Input should be a valid string"),
        ([SECRET], "Input should be a valid string"),
    ],
    ids=["empty", "blank", "4001", "emoji", "zero byte", "null", "list"],
)
def test_text_that_is_refused(racer: TestClient, car: Car, typed: object, message: str) -> None:
    note = add(racer, car, "Old")

    for response in [send(racer, car, typed), change(racer, car, note, typed)]:
        assert field_errors(response) == {"body": message}
        assert SECRET not in response.text
    assert notes_of(racer, car) == [note]


def test_broken_unicode_is_refused(racer: TestClient, car: Car) -> None:
    response = racer.post(
        f"/api/cars/{car.id}/notes",
        content=f'{{"key": "{uuid.uuid4()}", "body": "{SECRET} \\ud800"}}',
        headers={"Content-Type": "application/json"},
    )

    assert field_errors(response) == {"body": "Has a character that cannot be saved"}
    assert SECRET not in response.text
    assert notes_of(racer, car) == []


def test_a_long_text_from_before_is_shown_whole_and_shortened_when_edited(
    client: TestClient, db: Session, car: Car
) -> None:
    long = SECRET + "a" * 9_000
    db.add(CarNote(car_id=car.id, body=long))
    db.commit()
    [note] = notes_of(client, car)
    assert note["body"] == long

    refused = change(client, car, note, f"{long}!")
    assert field_errors(refused) == {
        "body": f"At most 4,000 characters. This has {len(long) + 1:,}."
    }
    assert notes_of(client, car) == [note]

    assert change(client, car, note, long[:4_000]).status_code == 200
    assert texts(client, car) == [long[:4_000]]


# Trying again, and two devices


def test_the_same_key_never_adds_a_note_twice(client: TestClient, db: Session, car: Car) -> None:
    key = uuid.uuid4()
    first = send(client, car, "Called the seller", key)
    again = send(client, car, " Called the seller\r\n", key)

    assert (first.status_code, again.status_code) == (201, 200)
    assert again.json() == first.json()
    assert notes_of(client, car) == [first.json()]

    other = send(client, car, SECRET, key)
    assert (other.status_code, other.json()) == (
        409,
        {"detail": "This note was already added, with another text."},
    )
    assert notes_of(client, car) == [first.json()]
    # Another car has keys of its own.
    second_car = make_car(db, db.get_one(User, car.user_id))
    assert send(client, second_car, SECRET, key).status_code == 201


def test_an_old_change_is_refused(client: TestClient, car: Car) -> None:
    note = add(client, car, "Old")
    newer = change(client, car, note, f"{SECRET}, newer").json()
    message = {"detail": "This note was changed meanwhile."}

    for response in [change(client, car, note, f"{SECRET}, mine"), delete(client, car, note)]:
        assert (response.status_code, response.json()) == (409, message)
    assert notes_of(client, car) == [newer]

    # After seeing the newer one.
    assert change(client, car, newer, "Mine").status_code == 200
    assert texts(client, car) == ["Mine"]


def test_a_microsecond_makes_a_difference(client: TestClient, db: Session, car: Car) -> None:
    """So the screen sends the time back exactly as it got it."""
    note = add(client, car, "Old")
    moment = dt.datetime(2026, 5, 1, 12, 0, 0, 123456, tzinfo=dt.UTC)
    db.execute(update(CarNote).values(updated_at=moment))
    db.commit()
    [now] = notes_of(client, car)
    assert now["updated_at"] == "2026-05-01T12:00:00.123456Z"

    cut = note | {"updated_at": "2026-05-01T12:00:00.123Z"}
    assert change(client, car, cut, "New").status_code == 409
    assert delete(client, car, cut).status_code == 409
    assert delete(client, car, now).status_code == 204


def test_the_same_change_again_is_fine(client: TestClient, car: Car) -> None:
    """Such as when the first answer never arrived."""
    note = add(client, car, "Old")
    first = change(client, car, note, "New")
    again = change(client, car, note, "New ")

    assert (first.status_code, again.status_code) == (200, 200)
    assert again.json() == first.json()


@pytest.mark.parametrize("time", [None, "", "yesterday", "2026-05-01T12:00:00"])
def test_the_time_is_needed(client: TestClient, car: Car, time: str | None) -> None:
    note = add(client, car, "Old")
    body = {"body": SECRET} | ({} if time is None else {"updated_at": time})
    params = {} if time is None else {"updated_at": time}

    for response in [
        client.put(f"/api/cars/{car.id}/notes/{note['id']}", json=body),
        client.delete(f"/api/cars/{car.id}/notes/{note['id']}", params=params),
    ]:
        assert list(field_errors(response)) == ["updated_at"]
        assert SECRET not in response.text
    assert notes_of(client, car) == [note]


def test_adding_twice_at_once(racer: TestClient, car: Car) -> None:
    for number in range(1, TRIES + 1):
        key = uuid.uuid4()

        answers = at_once(racer, *[lambda client, key=key: send(client, car, SECRET, key)] * 2)

        assert sorted(answer.status_code for answer in answers) == [200, 201]
        assert answers[0].json() == answers[1].json()
        assert len(notes_of(racer, car)) == number


def test_two_changes_at_once(racer: TestClient, car: Car) -> None:
    for _ in range(TRIES):
        note = add(racer, car, "Old")

        answers = at_once(
            racer,
            lambda client, note=note: change(client, car, note, f"{SECRET} 1"),
            lambda client, note=note: change(client, car, note, f"{SECRET} 2"),
        )

        assert sorted(answer.status_code for answer in answers) == [200, 409]
        [saved] = [answer.json() for answer in answers if answer.status_code == 200]
        assert notes_of(racer, car)[0] == saved


def test_a_change_and_a_deletion_at_once(racer: TestClient, car: Car) -> None:
    for _ in range(TRIES):
        note = add(racer, car, "Old")

        changed, deleted = at_once(
            racer,
            lambda client, note=note: change(client, car, note, SECRET),
            lambda client, note=note: delete(client, car, note),
        )

        # The first one wins. Newer text is never deleted unseen.
        if changed.status_code == 200:
            assert deleted.status_code == 409
            assert texts(racer, car) == [SECRET]
            assert delete(racer, car, changed.json()).status_code == 204
        else:
            assert (changed.status_code, deleted.status_code) == (404, 204)
        assert notes_of(racer, car) == []


def test_reading_does_not_wait_for_a_change(racer: TestClient, db: Session, car: Car) -> None:
    add(racer, car, "Old")
    db.scalar(select(Car).where(Car.id == car.id).with_for_update())

    with ThreadPoolExecutor(1) as pool:
        answer = pool.submit(racer.get, f"/api/cars/{car.id}/notes").result(timeout=10)

    assert answer.status_code == 200


# Whose note it is


def test_another_users_notes_are_out_of_reach(client: TestClient, owner: User, db: Session) -> None:
    theirs = make_car(db, make_user(db), Stage.REPAIR)
    row = CarNote(car_id=theirs.id, key=uuid.uuid4(), body=SECRET)
    db.add(row)
    db.commit()
    note = {"id": row.id, "updated_at": row.updated_at.isoformat()}

    for response in [
        client.get(f"/api/cars/{theirs.id}/notes"),
        send(client, theirs, "Mine now"),
        send(client, theirs, SECRET, row.key),
        change(client, theirs, note, "Mine now"),
        delete(client, theirs, note),
        client.get(f"/api/cars/{theirs.id}/deletion"),
    ]:
        assert (response.status_code, response.json()) == (404, {"detail": "Not found"})
    db.expire_all()
    assert db.scalars(select(CarNote.body)).all() == [SECRET]


def test_a_note_is_only_found_under_its_own_car(
    client: TestClient, owner: User, db: Session, car: Car
) -> None:
    """Also when both cars are the user's own, and for a note of someone else."""
    other = make_car(db, owner)
    note = add(client, car, SECRET)
    row = CarNote(car_id=make_car(db, make_user(db)).id, key=uuid.uuid4(), body=SECRET)
    db.add(row)
    db.commit()
    theirs = {"id": row.id, "updated_at": row.updated_at.isoformat()}

    for response in [
        change(client, other, note, "Moved"),
        delete(client, other, note),
        change(client, car, theirs, "Mine now"),
        delete(client, car, theirs),
    ]:
        assert (response.status_code, response.json()) == (404, {"detail": "Not found"})
    assert notes_of(client, other) == []
    assert notes_of(client, car) == [note]
    db.expire_all()
    assert db.scalar(select(CarNote.body).where(CarNote.id == row.id)) == SECRET


def test_notes_need_a_login(client: TestClient, db: Session) -> None:
    car = make_car(db, make_user(db))
    note = {"id": 1, "updated_at": LONG_AGO}

    for response in [
        client.get(f"/api/cars/{car.id}/notes"),
        send(client, car, SECRET),
        change(client, car, note, SECRET),
        delete(client, car, note),
    ]:
        assert response.status_code == 401
    assert db.scalars(select(CarNote)).all() == []


# Beside the rest of the car


@pytest.mark.parametrize("stage", list(Stage))
def test_every_stage_has_notes(client: TestClient, owner: User, db: Session, stage: Stage) -> None:
    car = make_car(db, owner, stage)
    note = add(client, car, "Two keys")
    changed = change(client, car, note, "One key").json()
    assert notes_of(client, car) == [changed]
    assert delete(client, car, changed).status_code == 204


def test_notes_stay_when_the_car_moves(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BIDDING)
    note = add(client, car, "Two keys")
    url = f"/api/cars/{car.id}"

    for answer in [
        lambda: client.post(f"{url}/stage", json={"stage": "lost"}),
        lambda: client.post(f"{url}/stage", json={"stage": "bidding"}),
        lambda: client.post(
            f"{url}/stage", json={"stage": "bought", "purchase_price_cents": 800_000}
        ),
        lambda: client.delete(f"{url}/purchase"),
        lambda: client.post(
            f"{url}/stage", json={"stage": "listed", "purchase_price_cents": 800_000}
        ),
        lambda: client.post(f"{url}/sale", json={"sale_price_cents": 900_000}),
        lambda: client.delete(f"{url}/sale"),
        lambda: client.patch(url, json={"color": "Blue"}),
    ]:
        assert answer().status_code == 200
        assert notes_of(client, car) == [note]


def test_a_note_changes_nothing_about_the_car(client: TestClient, car: Car) -> None:
    before = client.get(f"/api/cars/{car.id}").json()

    delete(client, car, add(client, car, "One"))
    add(client, car, SECRET)

    assert client.get(f"/api/cars/{car.id}").json() == before
    assert client.get("/api/cars", params={"q": "wintergreen"}).json() == []


def test_deleting_the_car_counts_and_deletes_its_notes(
    client: TestClient, owner: User, db: Session, car: Car
) -> None:
    kept = make_car(db, owner)
    add(client, kept, "Stays")
    for body in ["One", "Two"]:
        add(client, car, body)

    assert client.get(f"/api/cars/{car.id}/deletion").json()["notes"] == 2
    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    assert db.scalars(select(CarNote.body)).all() == ["Stays"]
    assert client.get(f"/api/cars/{car.id}/notes").status_code == 404


def test_an_app_from_before_is_told_that_the_notes_have_moved(client: TestClient, car: Car) -> None:
    """It sends the notes with every edit. Leaving them out without a word would lose the text."""
    new_car = {"year": 2018, "make": "Toyota", "model": "Camry"}
    before = client.get(f"/api/cars/{car.id}").json()
    assert "notes" not in before

    for response in [
        client.patch(f"/api/cars/{car.id}", json={"color": "Blue", "notes": SECRET}),
        client.patch(f"/api/cars/{car.id}", json={"color": "Blue", "notes": ""}),
        client.post("/api/cars", json=new_car | {"notes": SECRET}),
    ]:
        assert "Copy what you typed in Notes, then reload the app" in field_errors(response)[""]
        assert SECRET not in response.text
    assert client.get("/api/cars").json() == [
        {key: value for key, value in before.items() if key != "stage_changes"}
    ]


# Downloads


def test_only_all_data_holds_the_users_own_notes(
    client: TestClient, owner: User, db: Session
) -> None:
    theirs = make_car(db, make_user(db), Stage.SOLD)
    db.add(CarNote(car_id=theirs.id, key=uuid.uuid4(), body="OTHER-NOTE"))
    car = make_car(db, owner, Stage.SOLD)
    db.add(CarNote(car_id=car.id, body=f"{SECRET}\r\nfrom before"))
    db.commit()
    note = add(client, car, f"=1+1 {SECRET}")

    response = client.get("/api/export/data.json")

    data = json.loads(response.content)
    rows = db.scalars(select(CarNote).where(CarNote.car_id == car.id).order_by(CarNote.id)).all()
    assert data["car_notes"] == [
        {
            "id": row.id,
            "car_id": car.id,
            "body": row.body,
            "created_at": row.created_at.isoformat(),
            "updated_at": row.updated_at.isoformat(),
        }
        for row in rows
    ]
    assert [row["body"] for row in data["car_notes"]] == [f"{SECRET}\r\nfrom before", note["body"]]
    assert [set(row) & {"notes", "key"} for row in data["cars"]] == [set()]
    assert "OTHER-NOTE" not in response.text

    for name in ["cars", "overhead", "transactions"]:
        file = client.get(f"/api/export/{name}.csv", params={"year": 2026})
        assert file.status_code == 200
        assert SECRET not in file.text
