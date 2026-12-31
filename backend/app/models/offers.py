"""The offers buyers made for a car. The rules are in "Offers" in docs/domain.md.

An offer is only a note: it never counts in any figure, and accepting one is recording the sale.
"""

import datetime as dt

from sqlalchemy import CheckConstraint, ColumnElement, Date, DateTime, ForeignKey, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.cars import Car

# Without spaces around them.
MAX_BUYER_NAME_LENGTH = 100
MAX_PHONE_LENGTH = 40
MAX_NOTE_LENGTH = 500


class Offer(Base):
    __tablename__ = "offers"
    __table_args__ = (
        CheckConstraint("amount_cents >= 1", name="amount_positive"),
        CheckConstraint(
            f"char_length(buyer_name) BETWEEN 1 AND {MAX_BUYER_NAME_LENGTH}",
            name="buyer_name_length",
        ),
        CheckConstraint(
            f"char_length(phone) BETWEEN 1 AND {MAX_PHONE_LENGTH}", name="phone_length"
        ),
        CheckConstraint(f"char_length(note) BETWEEN 1 AND {MAX_NOTE_LENGTH}", name="note_length"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"), index=True)
    amount_cents: Mapped[int]
    date: Mapped[dt.date] = mapped_column(Date)
    buyer_name: Mapped[str | None] = mapped_column(Text)
    # As typed.
    phone: Mapped[str | None] = mapped_column(Text)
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
