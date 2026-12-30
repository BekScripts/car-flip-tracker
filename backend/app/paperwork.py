"""The paperwork checklist of a car: which items belong to it now, and how many are missing. The
rules are in "Paperwork" in docs/domain.md.

Facts only, never a verdict: "missing" means not ticked off here. Nothing says that a car can or
cannot be sold, or that the paperwork is complete.

Pure rules on plain values, so it never touches the database.
"""

import datetime as dt
from collections.abc import Iterable
from dataclasses import dataclass
from enum import StrEnum

from app.models import PURCHASED_STAGES, ChecklistItem, PaperworkItem, Stage, TitleType

SALVAGE_ITEMS = (
    ChecklistItem.DAMAGE_PHOTOS,
    ChecklistItem.PARTS_RECEIPTS,
    ChecklistItem.REBUILT_INSPECTION,
    ChecklistItem.REBUILT_TITLE,
)
SALE_ITEMS = (
    ChecklistItem.SALE_BILL_OF_SALE,
    ChecklistItem.TITLE_SIGNED_OVER,
    ChecklistItem.PLATE_REMOVED,
    ChecklistItem.NOTICE_OF_SALE,
)


class State(StrEnum):
    MISSING = "missing"
    DONE = "done"
    NOT_NEEDED = "not_needed"


@dataclass(frozen=True)
class Entry:
    """An item on the car's list: one of the checklist, or one the owner added."""

    # The saved row of an own item. Empty for an item of the checklist.
    id: int | None
    item: ChecklistItem | None
    name: str | None
    belongs: bool
    state: State
    date: dt.date | None
    note: str | None

    @property
    def missing(self) -> bool:
        return self.belongs and self.state == State.MISSING


def belongs(item: ChecklistItem, stage: str, title_type: str | None, in_loan: bool) -> bool:
    """Whether an item of the checklist belongs to a car now. Only bought cars have paperwork."""
    if stage not in PURCHASED_STAGES:
        return False
    if item in SALVAGE_ITEMS:
        return title_type == TitleType.SALVAGE
    if item == ChecklistItem.LIEN_RELEASE:
        return in_loan
    if item == ChecklistItem.TITLE_READY:
        return stage in (Stage.LISTED, Stage.SOLD)
    if item in SALE_ITEMS:
        return stage == Stage.SOLD
    return True


def state_of(row: PaperworkItem) -> State:
    if row.date is not None:
        return State.DONE
    return State.NOT_NEEDED if row.not_needed else State.MISSING


def is_untouched(state: State, note: str | None) -> bool:
    """An item of the checklist with neither state nor note is as if it was never touched."""
    return state == State.MISSING and note is None


def checklist(
    stage: str, title_type: str | None, in_loan: bool, rows: Iterable[PaperworkItem]
) -> list[Entry]:
    """The items of the checklist that belong to the car now or were touched, in the order of the
    checklist, then the owner's own items in the order they were added."""
    saved: dict[str | None, PaperworkItem] = {}
    own: list[PaperworkItem] = []
    for row in rows:
        if row.item is None:
            own.append(row)
        else:
            saved[row.item] = row

    entries = []
    for item in ChecklistItem:
        row = saved.get(item)
        now = belongs(item, stage, title_type, in_loan)
        # A touched item stays on the list after it stops belonging, such as when a sale is undone.
        if row is None and now:
            entries.append(Entry(None, item, None, True, State.MISSING, None, None))
        elif row is not None:
            entries.append(Entry(None, item, None, now, state_of(row), row.date, row.note))
    entries.extend(
        Entry(row.id, None, row.name, True, state_of(row), row.date, row.note)
        for row in sorted(own, key=lambda row: row.id)
    )
    return entries
