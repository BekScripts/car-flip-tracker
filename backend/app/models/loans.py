"""Loans, the share of each car in them, and payments. The rules are in "Loans" in docs/domain.md.

Only what was agreed and what was paid is stored. Balances, interest and payoff amounts are always
worked out from the full payment history by app.loans, because payments can be backdated or edited.
"""

import datetime as dt

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Text,
    UniqueConstraint,
    false,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base
from app.models.cars import Car, StageChange


class Loan(Base):
    __tablename__ = "loans"
    __table_args__ = (
        CheckConstraint("principal_cents > 0", name="principal_above_zero"),
        CheckConstraint("apr_basis_points >= 0", name="apr_not_negative"),
        CheckConstraint("term_months > 0", name="term_above_zero"),
        CheckConstraint("monthly_payment_cents > 0", name="monthly_payment_above_zero"),
        CheckConstraint("fees_cents >= 0", name="fees_not_negative"),
        CheckConstraint("first_due_date > start_date", name="first_due_after_start"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    lender: Mapped[str] = mapped_column(Text)
    start_date: Mapped[dt.date] = mapped_column(Date)
    # The sum of the shares.
    principal_cents: Mapped[int]
    # 7.25% is 725.
    apr_basis_points: Mapped[int]
    term_months: Mapped[int]
    monthly_payment_cents: Mapped[int]
    first_due_date: Mapped[dt.date] = mapped_column(Date)
    # Paid to the lender for the loan, apart from interest.
    fees_cents: Mapped[int] = mapped_column(default=0)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    shares: Mapped[list[LoanShare]] = relationship(
        back_populates="loan",
        order_by="LoanShare.id",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    payments: Mapped[list[LoanPayment]] = relationship(
        back_populates="loan",
        order_by="(LoanPayment.date, LoanPayment.id)",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id


class LoanShare(Base):
    """The part of a loan's principal that paid for one car. It keeps its own balance."""

    __tablename__ = "loan_shares"
    __table_args__ = (
        CheckConstraint("principal_cents > 0", name="principal_above_zero"),
        UniqueConstraint("loan_id", "car_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    loan_id: Mapped[int] = mapped_column(ForeignKey("loans.id", ondelete="CASCADE"), index=True)
    # A car with a loan cannot be deleted on its own, or the loan's figures would silently change.
    # Checked at commit, so that deleting a user, with their cars and loans, still works.
    car_id: Mapped[int] = mapped_column(
        ForeignKey("cars.id", deferrable=True, initially="DEFERRED"), index=True
    )
    principal_cents: Mapped[int]

    loan: Mapped[Loan] = relationship(back_populates="shares")
    car: Mapped[Car] = relationship()

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.loan.has(Loan.user_id == user_id)


class LoanPayment(Base):
    """Money paid to the lender, on the date it was paid. Split between the cars when it is used."""

    __tablename__ = "loan_payments"
    __table_args__ = (
        CheckConstraint("amount_cents > 0", name="amount_above_zero"),
        # A payment for one car must be for a car in the same loan, and keeps that share. Checked
        # at commit, so that deleting a loan, with its shares and payments, still works.
        ForeignKeyConstraint(
            ["loan_id", "car_id"],
            ["loan_shares.loan_id", "loan_shares.car_id"],
            name="fk_loan_payments_loan_id_car_id_loan_shares",
            deferrable=True,
            initially="DEFERRED",
        ),
        CheckConstraint(
            "sale_stage_change_id IS NULL OR car_id IS NOT NULL", name="sale_payoff_for_one_car"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    loan_id: Mapped[int] = mapped_column(ForeignKey("loans.id", ondelete="CASCADE"), index=True)
    date: Mapped[dt.date] = mapped_column(Date)
    amount_cents: Mapped[int]
    # Set when the payment is for one car only, such as paying off its share when it sells.
    car_id: Mapped[int | None]
    # Set when the payment paid off the car's share as part of recording its sale: the car's move
    # to sold in that sale. Undoing the sale deletes the payment, and a new sale date moves it.
    sale_stage_change_id: Mapped[int | None] = mapped_column(
        ForeignKey("stage_changes.id", ondelete="SET NULL"), index=True
    )
    # Set when the owner changed the date or amount of a payoff recorded with a sale, such as to
    # the lender's real figure. A new sale date then leaves it as it is.
    changed_by_owner: Mapped[bool] = mapped_column(default=False, server_default=false())
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    loan: Mapped[Loan] = relationship(back_populates="payments")
    sale_stage_change: Mapped[StageChange | None] = relationship()

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.loan.has(Loan.user_id == user_id)
