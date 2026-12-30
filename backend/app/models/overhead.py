"""Overhead: costs of the business not tied to one car. The rules are in "Overhead" in
docs/domain.md, and the dates and amounts of repeating ones are worked out in app/overhead.py."""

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
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, one_of


class OverheadCategory(StrEnum):
    LICENSE_BOND = "license_bond"
    INSURANCE = "insurance"
    RENT_LOT = "rent_lot"
    TOOLS_EQUIPMENT = "tools_equipment"
    ADVERTISING = "advertising"
    SOFTWARE = "software"
    FUEL_TRAVEL = "fuel_travel"
    PHONE_INTERNET = "phone_internet"
    ACCOUNTING_LEGAL = "accounting_legal"
    LOST_BIDS = "lost_bids"
    OTHER = "other"


class Repeat(StrEnum):
    MONTHLY = "monthly"
    YEARLY = "yearly"


class Overhead(Base):
    """A cost paid once on its date, or repeating from it every month or year."""

    __tablename__ = "overhead"
    __table_args__ = (
        CheckConstraint(one_of("category", OverheadCategory), name="category_known"),
        CheckConstraint(f"repeat IS NULL OR {one_of('repeat', Repeat)}", name="repeat_known"),
        CheckConstraint("amount_cents >= 0", name="amount_not_negative"),
        CheckConstraint("end_date IS NULL OR repeat IS NOT NULL", name="end_date_only_repeating"),
        CheckConstraint("end_date IS NULL OR end_date >= date", name="end_date_not_before_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # When it was paid, or when a repeating cost was first paid.
    date: Mapped[dt.date] = mapped_column(Date)
    category: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    vendor: Mapped[str | None] = mapped_column(Text)
    # A repeating cost's first amount. Later amounts are in amount_changes.
    amount_cents: Mapped[int]
    repeat: Mapped[str | None] = mapped_column(Text)
    # The last day it can repeat on, if it ends.
    end_date: Mapped[dt.date | None] = mapped_column(Date)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    amount_changes: Mapped[list[OverheadAmountChange]] = relationship(
        back_populates="overhead",
        order_by="OverheadAmountChange.starts_on",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id


class OverheadAmountChange(Base):
    """A new amount for a repeating cost, from a date on. The payments before it keep theirs."""

    __tablename__ = "overhead_amount_changes"
    __table_args__ = (
        CheckConstraint("amount_cents >= 0", name="amount_not_negative"),
        UniqueConstraint("overhead_id", "starts_on"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    overhead_id: Mapped[int] = mapped_column(
        ForeignKey("overhead.id", ondelete="CASCADE"), index=True
    )
    starts_on: Mapped[dt.date] = mapped_column(Date)
    amount_cents: Mapped[int]

    overhead: Mapped[Overhead] = relationship(back_populates="amount_changes")

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.overhead.has(Overhead.user_id == user_id)
