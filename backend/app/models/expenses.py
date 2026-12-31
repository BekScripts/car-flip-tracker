"""Expenses and refunds of a car. The rules behind the checks are in docs/domain.md."""

import datetime as dt
from enum import StrEnum

from sqlalchemy import CheckConstraint, ColumnElement, Date, DateTime, ForeignKey, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, one_of
from app.models.cars import Car
from app.models.files import StoredFile


class ExpenseCategory(StrEnum):
    AUCTION_FEES = "auction_fees"
    SHIPPING = "shipping"
    PARTS = "parts"
    LABOR = "labor"
    BODY_PAINT = "body_paint"
    TIRES = "tires"
    DETAILING = "detailing"
    INSPECTION_TITLE = "inspection_title"
    STORAGE = "storage"
    FUEL = "fuel"
    INSURANCE = "insurance"
    ADVERTISING = "advertising"
    SELLING_FEES = "selling_fees"
    OTHER = "other"


class Expense(Base):
    """A dated cost of a car. A refund, such as a part sold off the car, lowers the car's cost."""

    __tablename__ = "expenses"
    __table_args__ = (
        CheckConstraint(one_of("category", ExpenseCategory), name="category_known"),
        # Refunds are marked with is_refund, never stored as negative amounts.
        CheckConstraint("amount_cents >= 0", name="amount_not_negative"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"), index=True)
    date: Mapped[dt.date] = mapped_column(Date)
    category: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    vendor: Mapped[str | None] = mapped_column(Text)
    amount_cents: Mapped[int]
    is_refund: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    car: Mapped[Car] = relationship(back_populates="expenses")
    # Only the rows. Whoever deletes an expense also removes the files on disk.
    files: Mapped[list[StoredFile]] = relationship(
        order_by=StoredFile.id, cascade="all, delete-orphan", passive_deletes=True
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.car.has(Car.user_id == user_id)
