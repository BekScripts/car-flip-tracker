"""Cars and their stage history. The rules behind the checks are in docs/domain.md."""

import datetime as dt
from enum import StrEnum
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Text,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, one_of

if TYPE_CHECKING:
    from app.models.expenses import Expense


class Stage(StrEnum):
    BIDDING = "bidding"
    BOUGHT = "bought"
    SHIPPING = "shipping"
    REPAIR = "repair"
    LISTED = "listed"
    SOLD = "sold"
    LOST = "lost"


# Stages that need a purchase price and date.
PURCHASED_STAGES = (Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED, Stage.SOLD)


class TitleType(StrEnum):
    CLEAN = "clean"
    REBUILT = "rebuilt"
    SALVAGE = "salvage"
    OTHER = "other"


# Since 1981 a VIN is 17 letters and digits, without I, O and Q. Older cars have shorter ones.
# Stored in capitals without spaces.
VIN_PATTERN = r"^([A-HJ-NPR-Z0-9]{17}|[A-Z0-9]{5,13})$"


class Car(Base):
    __tablename__ = "cars"
    __table_args__ = (
        CheckConstraint(one_of("stage", Stage), name="stage_known"),
        CheckConstraint(
            f"title_type IS NULL OR {one_of('title_type', TitleType)}", name="title_type_known"
        ),
        CheckConstraint(f"vin ~ '{VIN_PATTERN}'", name="vin_format"),
        CheckConstraint("mileage >= 0", name="mileage_not_negative"),
        CheckConstraint("max_bid_cents >= 0", name="max_bid_not_negative"),
        CheckConstraint("purchase_price_cents >= 0", name="purchase_price_not_negative"),
        CheckConstraint("asking_price_cents >= 0", name="asking_price_not_negative"),
        CheckConstraint("sale_price_cents >= 0", name="sale_price_not_negative"),
        CheckConstraint("lost_sold_for_cents >= 0", name="lost_sold_for_not_negative"),
        CheckConstraint(
            f"NOT {one_of('stage', PURCHASED_STAGES)}"
            " OR (purchase_price_cents IS NOT NULL AND purchase_date IS NOT NULL)",
            name="purchased_has_purchase",
        ),
        CheckConstraint(
            f"stage <> '{Stage.SOLD}' OR (sale_price_cents IS NOT NULL AND sale_date IS NOT NULL)",
            name="sold_has_sale",
        ),
        # A lost car can come back at a later auction, and a sold car can be bought again, so only
        # the cars in progress must have different VINs.
        Index(
            "uq_cars_user_id_vin",
            "user_id",
            "vin",
            unique=True,
            postgresql_where=text(f"NOT {one_of('stage', (Stage.LOST, Stage.SOLD))}"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)

    # Only year, make and model are required, because cars get added in a hurry.
    year: Mapped[int]
    make: Mapped[str] = mapped_column(Text)
    model: Mapped[str] = mapped_column(Text)
    trim: Mapped[str | None] = mapped_column(Text)
    vin: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(Text)
    mileage: Mapped[int | None]
    body_type: Mapped[str | None] = mapped_column(Text)
    title_type: Mapped[str | None] = mapped_column(Text)

    auction_source: Mapped[str | None] = mapped_column(Text)
    lot_number: Mapped[str | None] = mapped_column(Text)
    location: Mapped[str | None] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(Text)
    damage_notes: Mapped[str | None] = mapped_column(Text)
    notes: Mapped[str | None] = mapped_column(Text)

    stage: Mapped[str] = mapped_column(Text, default=Stage.BIDDING)
    auction_date: Mapped[dt.date | None] = mapped_column(Date)
    max_bid_cents: Mapped[int | None]
    purchase_price_cents: Mapped[int | None]
    purchase_date: Mapped[dt.date | None] = mapped_column(Date)
    # The last day to pick it up from the auction or seller.
    pickup_deadline: Mapped[dt.date | None] = mapped_column(Date)
    asking_price_cents: Mapped[int | None]
    listed_date: Mapped[dt.date | None] = mapped_column(Date)
    listed_where: Mapped[str | None] = mapped_column(Text)
    sale_price_cents: Mapped[int | None]
    sale_date: Mapped[dt.date | None] = mapped_column(Date)
    buyer_name: Mapped[str | None] = mapped_column(Text)
    # What the car went for at the auction we lost.
    lost_sold_for_cents: Mapped[int | None]

    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    stage_changes: Mapped[list[StageChange]] = relationship(
        back_populates="car",
        order_by="(StageChange.date, StageChange.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    expenses: Mapped[list[Expense]] = relationship(
        back_populates="car",
        order_by="(Expense.date, Expense.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id

    @property
    def stage_date(self) -> dt.date:
        """When the car moved to its current stage: the date of the last change made."""
        return max(self.stage_changes, key=lambda change: change.id).date


class StageChange(Base):
    """One move of a car to a stage, on the date it happened."""

    __tablename__ = "stage_changes"
    __table_args__ = (CheckConstraint(one_of("stage", Stage), name="stage_known"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id", ondelete="CASCADE"), index=True)
    stage: Mapped[str] = mapped_column(Text)
    date: Mapped[dt.date] = mapped_column(Date)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    car: Mapped[Car] = relationship(back_populates="stage_changes")

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.car.has(Car.user_id == user_id)
