"""The dated notes of a car. The rules are in "Notes" in docs/domain.md."""

import datetime as dt
import uuid

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.cars import Car

# Without blank space around it.
MAX_TEXT_LENGTH = 4_000


class CarNote(Base):
    __tablename__ = "car_notes"
    __table_args__ = (
        # Also the index of car_id, as its first column. A car has at most one note without a key.
        UniqueConstraint(
            "car_id", "key", name="uq_car_notes_car_id_key", postgresql_nulls_not_distinct=True
        ),
        # PostgreSQL shows the row when this fails, so the API checks the length before.
        CheckConstraint(
            f"char_length(body) >= 1 AND (key IS NULL OR char_length(body) <= {MAX_TEXT_LENGTH})",
            name="body_length",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"))
    # Made by the browser, so that sending the same note again never adds it twice. Empty only for
    # the text a car had before there were notes, which had no limit.
    key: Mapped[uuid.UUID | None]
    body: Mapped[str] = mapped_column(Text)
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
