"""Estimates for bidding on a car, and each user's defaults for them. The rules are in "Bids" in
docs/domain.md, and the math is in app/bids.py."""

import datetime as dt

from sqlalchemy import CheckConstraint, ColumnElement, DateTime, ForeignKey, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.cars import Car

# A target profit is an amount or a percentage of the total cost, never both.
ONE_TARGET = "(target_profit_cents IS NULL) <> (target_profit_basis_points IS NULL)"


def not_negative(*columns: str) -> list[CheckConstraint]:
    return [CheckConstraint(f"{column} >= 0", name=f"{column}_not_negative") for column in columns]


class BidDefaults(Base):
    """What a car's estimates start from. Users without a row start from 0."""

    __tablename__ = "bid_defaults"
    __table_args__ = (
        CheckConstraint(ONE_TARGET, name="one_target"),
        *not_negative(
            "auction_fee_basis_points",
            "auction_fee_fixed_cents",
            "target_profit_cents",
            "target_profit_basis_points",
        ),
    )

    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # 12.5% of the bid is 1250.
    auction_fee_basis_points: Mapped[int]
    auction_fee_fixed_cents: Mapped[int]
    target_profit_cents: Mapped[int | None]
    # Of the total cost: 2000 is 20%.
    target_profit_basis_points: Mapped[int | None]
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id


class BidEstimate(Base):
    """What a car is expected to cost and sell for. Kept after it is bought, to compare."""

    __tablename__ = "bid_estimates"
    __table_args__ = (
        CheckConstraint(ONE_TARGET, name="one_target"),
        *not_negative(
            "expected_sale_price_cents",
            "repairs_cents",
            "shipping_cents",
            "selling_costs_cents",
            "other_costs_cents",
            "auction_fee_basis_points",
            "auction_fee_fixed_cents",
            "target_profit_cents",
            "target_profit_basis_points",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"), unique=True)
    # Empty until known. Without it there is no maximum bid.
    expected_sale_price_cents: Mapped[int | None]
    repairs_cents: Mapped[int]
    shipping_cents: Mapped[int]
    selling_costs_cents: Mapped[int]
    other_costs_cents: Mapped[int]
    auction_fee_basis_points: Mapped[int]
    auction_fee_fixed_cents: Mapped[int]
    target_profit_cents: Mapped[int | None]
    target_profit_basis_points: Mapped[int | None]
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
