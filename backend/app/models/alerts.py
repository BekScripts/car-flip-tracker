"""Alerts that were put off until a date. The rules are in "Alerts" in docs/domain.md.

The alerts themselves are never stored: app/alerts.py works them out every time.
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
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, one_of


class AlertKind(StrEnum):
    """What an alert is about, in the order of docs/domain.md, which is the order of the list."""

    LOAN_OVERDUE = "loan_overdue"
    AUCTION_SOON = "auction_soon"
    PICKUP = "pickup"
    LOAN_DUE = "loan_due"
    AUCTION_PASSED = "auction_passed"
    SOLD_LOAN_OPEN = "sold_loan_open"
    BACKUP = "backup"
    TITLE = "title"
    REPAIRS_OVER = "repairs_over"
    LISTED_LONG = "listed_long"


# An overdue loan costs money every day, so it always shows.
SNOOZABLE_KINDS = tuple(kind for kind in AlertKind if kind != AlertKind.LOAN_OVERDUE)


class AlertSnooze(Base):
    """At most one per alert: its kind and the car and loan it is about."""

    __tablename__ = "alert_snoozes"
    __table_args__ = (
        CheckConstraint(one_of("kind", SNOOZABLE_KINDS), name="kind_snoozable"),
        # An alert without a car or a loan is one alert too, so empty ones count as the same.
        UniqueConstraint(
            "user_id", "kind", "car_id", "loan_id", postgresql_nulls_not_distinct=True
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # The unique alert per user also finds a user's rows, so it needs no index of its own.
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(Text)
    car_id: Mapped[int | None] = mapped_column(
        ForeignKey("cars.id", ondelete="CASCADE"), index=True
    )
    loan_id: Mapped[int | None] = mapped_column(
        ForeignKey("loans.id", ondelete="CASCADE"), index=True
    )
    # The alert's date when it was snoozed. With another date, the alert is back at once.
    date: Mapped[dt.date | None] = mapped_column(Date)
    # The day it comes back.
    until: Mapped[dt.date] = mapped_column(Date)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id
