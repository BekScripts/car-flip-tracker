"""The paperwork checklist of a car. The rules are in "Paperwork" in docs/domain.md, and the pure
ones in app/paperwork.py.

Facts only: what is ticked off here and what is not. Never whether a car can be sold.
"""

import datetime as dt
from typing import Annotated

from fastapi import APIRouter, HTTPException, status
from pydantic import AfterValidator, BaseModel, ConfigDict
from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app import dates, paperwork
from app.api.cars import Db, refuse, required_text
from app.api.fields import OptionalText, RecordDate
from app.api.ownership import get_owned_or_404, lock_child_or_404, lock_owned_or_404
from app.api.security import CurrentSession
from app.models import PURCHASED_STAGES, Car, ChecklistItem, LoanShare, PaperworkItem
from app.models.paperwork import MAX_NAME_LENGTH, MAX_NOTE_LENGTH
from app.paperwork import State

router = APIRouter()


def check_name(value: str) -> str:
    value = required_text(value)
    if len(value) > MAX_NAME_LENGTH:
        raise ValueError(f"At most {MAX_NAME_LENGTH} characters")
    return value


def check_note(value: str | None) -> str | None:
    if value is not None and len(value) > MAX_NOTE_LENGTH:
        raise ValueError(f"At most {MAX_NOTE_LENGTH} characters")
    return value


def not_after_today(value: dt.date) -> dt.date:
    if value > dates.today():
        raise ValueError("Must not be after today")
    return value


Name = Annotated[str, AfterValidator(check_name)]
Note = Annotated[OptionalText, AfterValidator(check_note)]
DoneDate = Annotated[RecordDate, AfterValidator(not_after_today)]


class ItemBody(BaseModel):
    """Replaces the state, date and note."""

    model_config = ConfigDict(extra="forbid")

    state: State = State.MISSING
    # Only for a done item: when it was done. Today when left out.
    date: DoneDate | None = None
    note: Note = None


class OwnItemBody(ItemBody):
    # Two items may have the same name.
    name: Name


class EntryResponse(BaseModel):
    # Only for the owner's own items, to change or delete them.
    id: int | None
    # An item of the checklist, or else the owner's own name for it.
    item: ChecklistItem | None
    name: str | None
    # Whether it belongs to the car now. A touched item stays on the list when it no longer
    # belongs, and then never counts as missing.
    belongs: bool
    state: State
    # When it was done. Empty unless it is done.
    date: dt.date | None
    note: str | None


class PaperworkResponse(BaseModel):
    # The items of the checklist, in its order, then the owner's own items as they were added.
    items: list[EntryResponse]
    # The items that belong to the car now and are neither done nor marked as not needed.
    missing: int


def check_car_has_paperwork(car: Car) -> None:
    """Undoing a win keeps the rows out of sight, and they are back once the car is bought again."""
    if car.stage not in PURCHASED_STAGES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A car in {car.stage} has no paperwork, because it was not bought.",
        )


def locked_car(db: Session, car_id: int, user_id: int) -> Car:
    car = lock_owned_or_404(db, Car, car_id, user_id)
    check_car_has_paperwork(car)
    return car


def own_item(db: Session, item_id: int, user_id: int) -> PaperworkItem:
    """An item the owner added, with its car locked. The rows of the checklist's items are reached
    by their key."""
    row = lock_child_or_404(db, PaperworkItem, item_id, Car, PaperworkItem.car_id, user_id)
    if row.name is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    check_car_has_paperwork(row.car)
    return row


def checked(body: ItemBody) -> tuple[dt.date | None, bool]:
    """The date and the not needed mark of the state, or a 422 for a date the state has not."""
    if body.state != State.DONE and body.date is not None:
        refuse({"date": "Only for a done item"})
    if body.state == State.DONE:
        return body.date or dates.today(), False
    return None, body.state == State.NOT_NEEDED


def save(row: PaperworkItem, body: ItemBody) -> None:
    row.date, row.not_needed = checked(body)
    row.note = body.note


def list_of(db: Session, car: Car) -> PaperworkResponse:
    """The car's list, with the same three queries however many items it has."""
    in_loan = db.scalar(select(exists().where(LoanShare.car_id == car.id)))
    rows = db.scalars(select(PaperworkItem).where(PaperworkItem.car_id == car.id))
    entries = paperwork.checklist(car.stage, car.title_type, bool(in_loan), rows)
    return PaperworkResponse(
        items=[
            EntryResponse(
                id=entry.id,
                item=entry.item,
                name=entry.name,
                belongs=entry.belongs,
                state=entry.state,
                date=entry.date,
                note=entry.note,
            )
            for entry in entries
        ],
        missing=sum(entry.missing for entry in entries),
    )


def saved_list(db: Session, car: Car) -> PaperworkResponse:
    """Save, with the list built before the commit lets the car go, as in save_car()."""
    db.flush()
    answer = list_of(db, car)
    db.commit()
    return answer


@router.get("/cars/{car_id}/paperwork")
def get_paperwork(car_id: int, session: CurrentSession, db: Db) -> PaperworkResponse:
    """The checklist of a bought car, with how many of its items are missing."""
    car = get_owned_or_404(db, Car, car_id, session.user_id)
    check_car_has_paperwork(car)
    return list_of(db, car)


@router.put("/cars/{car_id}/paperwork/{item}")
def set_item(
    car_id: int, item: ChecklistItem, body: ItemBody, session: CurrentSession, db: Db
) -> PaperworkResponse:
    """Done on a date, or not needed, or neither, with an optional note. Neither and no note puts
    the item back as if it was never touched."""
    car = locked_car(db, car_id, session.user_id)
    row = db.scalar(
        select(PaperworkItem).where(PaperworkItem.car_id == car.id, PaperworkItem.item == item)
    ) or PaperworkItem(car_id=car.id, item=item)
    save(row, body)
    if not paperwork.is_untouched(body.state, body.note):
        db.add(row)
    elif row.id is not None:
        db.delete(row)
    return saved_list(db, car)


@router.post("/cars/{car_id}/paperwork", status_code=status.HTTP_201_CREATED)
def add_own_item(
    car_id: int, body: OwnItemBody, session: CurrentSession, db: Db
) -> PaperworkResponse:
    """Add an item of the owner's own, which always belongs to the car."""
    car = locked_car(db, car_id, session.user_id)
    row = PaperworkItem(car_id=car.id, name=body.name)
    save(row, body)
    db.add(row)
    return saved_list(db, car)


@router.put("/paperwork/{item_id}")
def update_own_item(
    item_id: int, body: OwnItemBody, session: CurrentSession, db: Db
) -> PaperworkResponse:
    """Replace the name, state, date and note of an item the owner added."""
    row = own_item(db, item_id, session.user_id)
    row.name = body.name
    save(row, body)
    return saved_list(db, row.car)


@router.delete("/paperwork/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_own_item(item_id: int, session: CurrentSession, db: Db) -> None:
    db.delete(own_item(db, item_id, session.user_id))
    db.commit()
