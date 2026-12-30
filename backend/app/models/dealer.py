"""Each user's dealer license. The rules are in "Dealer count" in docs/domain.md."""

import datetime as dt

from sqlalchemy import CheckConstraint, ColumnElement, Date, DateTime, ForeignKey, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

# As typed, without spaces around it.
MAX_NUMBER_LENGTH = 50


class DealerLicense(Base):
    """At most one per user. Users without a row have none."""

    __tablename__ = "dealer_licenses"
    __table_args__ = (
        CheckConstraint(
            f"char_length(number) BETWEEN 1 AND {MAX_NUMBER_LENGTH}", name="number_length"
        ),
    )

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    number: Mapped[str] = mapped_column(Text)
    expiry_date: Mapped[dt.date] = mapped_column(Date)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id
