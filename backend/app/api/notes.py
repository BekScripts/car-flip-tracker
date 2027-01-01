"""The dated notes of a car, in any stage. The rules are in "Notes" in docs/domain.md.

They are private: no answer but the note itself has its text, so not an error, a log or an address.
"""

import datetime as dt
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import AfterValidator, AwareDatetime, BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.cars import Db
from app.api.fields import WithoutInput
from app.api.ownership import first_or_404, get_owned_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.config import get_settings
from app.models import Car, CarNote
from app.models.notes import MAX_TEXT_LENGTH

router = APIRouter(prefix="/cars/{car_id}/notes", route_class=WithoutInput)


def check_text(value: str) -> str:
    """As typed, with its line breaks, but without blank space around it."""
    value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not value:
        raise ValueError("Required")
    # A zero byte, or half of a character, which the database would refuse.
    if "\0" in value or any("\ud800" <= character <= "\udfff" for character in value):
        raise ValueError("Has a character that cannot be saved")
    if len(value) > MAX_TEXT_LENGTH:
        raise ValueError(f"At most {MAX_TEXT_LENGTH:,} characters. This has {len(value):,}.")
    return value


NoteText = Annotated[str, AfterValidator(check_text)]


class NewNote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Made by the browser. Sending the same note again with the same key adds nothing.
    key: UUID
    body: NoteText


class NoteChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    body: NoteText
    # Of the note that was changed, exactly as it was sent.
    updated_at: AwareDatetime


class NoteResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    body: str
    created_at: dt.datetime
    # The same as created_at until the text is changed.
    updated_at: dt.datetime


class NotesResponse(BaseModel):
    # APP_TIMEZONE, to show the times in.
    time_zone: str
    # Newest first.
    notes: list[NoteResponse]


def locked_note(db: Session, car_id: int, note_id: int, user_id: int) -> CarNote:
    """A note to change or delete, with its car locked. Under another car it is not found."""
    car = lock_owned_or_404(db, Car, car_id, user_id)
    note = get_owned_or_404(db, CarNote, note_id, user_id)
    return first_or_404([note] if note.car_id == car.id else [])


def check_unchanged(note: CarNote, updated_at: dt.datetime) -> None:
    if note.updated_at != updated_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "This note was changed meanwhile.")


@router.get("")
def list_notes(car_id: int, session: CurrentSession, db: Db) -> NotesResponse:
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    notes = db.scalars(
        select(CarNote)
        .where(CarNote.car_id == car.id)
        .order_by(CarNote.created_at.desc(), CarNote.id.desc())
    )
    return NotesResponse(
        time_zone=get_settings().app_timezone,
        notes=[NoteResponse.model_validate(note) for note in notes],
    )


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    responses={status.HTTP_200_OK: {"model": NoteResponse}},
)
def add_note(
    car_id: int, body: NewNote, response: Response, session: CurrentSession, db: Db
) -> NoteResponse:
    """Add a note, dated now. When it was added before, such as when the answer never arrived, the
    answer is the note that is there."""
    car = lock_owned_or_404(db, Car, car_id, session.user_id)
    note = db.scalar(select(CarNote).where(CarNote.car_id == car.id, CarNote.key == body.key))
    if note is not None:
        if note.body != body.body:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "This note was already added, with another text."
            )
        response.status_code = status.HTTP_200_OK
        return NoteResponse.model_validate(note)
    note = CarNote(car_id=car.id, key=body.key, body=body.body)
    return save(db, note)


@router.put("/{note_id}")
def change_note(
    car_id: int, note_id: int, body: NoteChange, session: CurrentSession, db: Db
) -> NoteResponse:
    """Replace the text. It keeps its place in the list."""
    note = locked_note(db, car_id, note_id, session.user_id)
    # Nothing to save, such as when it was saved before and the answer never arrived.
    if note.body == body.body:
        return NoteResponse.model_validate(note)
    check_unchanged(note, body.updated_at)
    note.body = body.body
    return save(db, note)


@router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(
    car_id: int, note_id: int, updated_at: AwareDatetime, session: CurrentSession, db: Db
) -> None:
    """Delete a note for good, as it was when updated_at was sent."""
    note = locked_note(db, car_id, note_id, session.user_id)
    check_unchanged(note, updated_at)
    db.delete(note)
    db.commit()


def save(db: Session, note: CarNote) -> NoteResponse:
    """The answer is built before the commit lets the car go, as in save_car()."""
    db.add(note)
    db.flush()
    answer = NoteResponse.model_validate(note)
    db.commit()
    return answer
