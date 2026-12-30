"""create loans, loan shares and loan payments

Revision ID: f5b7c94596b9
Revises: bacfa19b937a
Create Date: 2026-12-30 02:15:31

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f5b7c94596b9"
down_revision: str | Sequence[str] | None = "bacfa19b937a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "loans",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("lender", sa.Text(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("principal_cents", sa.Integer(), nullable=False),
        sa.Column("apr_basis_points", sa.Integer(), nullable=False),
        sa.Column("term_months", sa.Integer(), nullable=False),
        sa.Column("monthly_payment_cents", sa.Integer(), nullable=False),
        sa.Column("first_due_date", sa.Date(), nullable=False),
        sa.Column("fees_cents", sa.Integer(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("apr_basis_points >= 0", name=op.f("ck_loans_apr_not_negative")),
        sa.CheckConstraint("fees_cents >= 0", name=op.f("ck_loans_fees_not_negative")),
        sa.CheckConstraint(
            "first_due_date > start_date", name=op.f("ck_loans_first_due_after_start")
        ),
        sa.CheckConstraint(
            "monthly_payment_cents > 0", name=op.f("ck_loans_monthly_payment_above_zero")
        ),
        sa.CheckConstraint("principal_cents > 0", name=op.f("ck_loans_principal_above_zero")),
        sa.CheckConstraint("term_months > 0", name=op.f("ck_loans_term_above_zero")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_loans_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_loans")),
    )
    op.create_index(op.f("ix_loans_user_id"), "loans", ["user_id"], unique=False)
    op.create_table(
        "loan_shares",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("principal_cents", sa.Integer(), nullable=False),
        sa.CheckConstraint("principal_cents > 0", name=op.f("ck_loan_shares_principal_above_zero")),
        sa.ForeignKeyConstraint(
            ["car_id"],
            ["cars.id"],
            name=op.f("fk_loan_shares_car_id_cars"),
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"], ["loans.id"], name=op.f("fk_loan_shares_loan_id_loans"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_loan_shares")),
        sa.UniqueConstraint("loan_id", "car_id", name=op.f("uq_loan_shares_loan_id")),
    )
    op.create_index(op.f("ix_loan_shares_car_id"), "loan_shares", ["car_id"], unique=False)
    op.create_index(op.f("ix_loan_shares_loan_id"), "loan_shares", ["loan_id"], unique=False)
    op.create_table(
        "loan_payments",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("loan_id", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("amount_cents > 0", name=op.f("ck_loan_payments_amount_above_zero")),
        sa.ForeignKeyConstraint(
            ["loan_id", "car_id"],
            ["loan_shares.loan_id", "loan_shares.car_id"],
            name="fk_loan_payments_loan_id_car_id_loan_shares",
            deferrable=True,
            initially="DEFERRED",
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"],
            ["loans.id"],
            name=op.f("fk_loan_payments_loan_id_loans"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_loan_payments")),
    )
    op.create_index(op.f("ix_loan_payments_loan_id"), "loan_payments", ["loan_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_loan_payments_loan_id"), table_name="loan_payments")
    op.drop_table("loan_payments")
    op.drop_index(op.f("ix_loan_shares_loan_id"), table_name="loan_shares")
    op.drop_index(op.f("ix_loan_shares_car_id"), table_name="loan_shares")
    op.drop_table("loan_shares")
    op.drop_index(op.f("ix_loans_user_id"), table_name="loans")
    op.drop_table("loans")
