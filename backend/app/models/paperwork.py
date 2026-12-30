"""The paperwork checklist of a car. The rules are in "Paperwork" in docs/domain.md.

A row exists only for an item that was touched or added, so cars need nothing filled in.
"""

import datetime as dt
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, one_of
from app.models.cars import Car


class ChecklistItem(StrEnum):
    """The items of the checklist, in the order of docs/domain.md."""

    PURCHASE_BILL_OF_SALE = "purchase_bill_of_sale"
    TITLE_RECEIVED = "title_received"
    DAMAGE_PHOTOS = "damage_photos"
    PARTS_RECEIPTS = "parts_receipts"
    REBUILT_INSPECTION = "rebuilt_inspection"
    REBUILT_TITLE = "rebuilt_title"
    LIEN_RELEASE = "lien_release"
    TITLE_READY = "title_ready"
    SALE_BILL_OF_SALE = "sale_bill_of_sale"
    TITLE_SIGNED_OVER = "title_signed_over"
    PLATE_REMOVED = "plate_removed"
    NOTICE_OF_SALE = "notice_of_sale"


# Without spaces around them.
MAX_NAME_LENGTH = 100
MAX_NOTE_LENGTH = 500


class PaperworkItem(Base):
    """An item of the checklist that was touched, or one the owner added with its own name."""

    __tablename__ = "paperwork_items"
    __table_args__ = (
        CheckConstraint(f"item IS NULL OR {one_of('item', ChecklistItem)}", name="item_known"),
        CheckConstraint("(item IS NULL) <> (name IS NULL)", name="item_or_name"),
        CheckConstraint(f"char_length(name) BETWEEN 1 AND {MAX_NAME_LENGTH}", name="name_length"),
        CheckConstraint(f"char_length(note) <= {MAX_NOTE_LENGTH}", name="note_length"),
        CheckConstraint("date IS NULL OR NOT not_needed", name="done_or_not_needed"),
        UniqueConstraint("car_id", "item"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # The unique item per car also finds a car's rows, so it needs no index of its own.
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"))
    # An item of the checklist, or else the owner's own name for it.
    item: Mapped[str | None] = mapped_column(Text)
    name: Mapped[str | None] = mapped_column(Text)
    # When it was done. Empty while it is not done.
    date: Mapped[dt.date | None] = mapped_column(Date)
    not_needed: Mapped[bool] = mapped_column(default=False, server_default=false())
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    car: Mapped[Car] = relationship()

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.car.has(Car.user_id == user_id)
