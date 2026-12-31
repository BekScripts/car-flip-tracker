"""add pickup deadline and create alert snoozes

Revision ID: 1ec27d8fe289
Revises: 198d713a169e
Create Date: 2026-12-31 05:46:02.577868

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "1ec27d8fe289"
down_revision: str | Sequence[str] | None = "198d713a169e"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "alert_snoozes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=True),
        sa.Column("loan_id", sa.Integer(), nullable=True),
        sa.Column("date", sa.Date(), nullable=True),
        sa.Column("until", sa.Date(), nullable=False),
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
        sa.CheckConstraint(
            "kind IN ('auction_soon', 'pickup', 'loan_due', 'auction_passed', 'sold_loan_open',"
            " 'backup', 'title', 'repairs_over', 'listed_long')",
            name=op.f("ck_alert_snoozes_kind_snoozable"),
        ),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_alert_snoozes_car_id_cars"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["loan_id"],
            ["loans.id"],
            name=op.f("fk_alert_snoozes_loan_id_loans"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_alert_snoozes_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_alert_snoozes")),
        sa.UniqueConstraint(
            "user_id",
            "kind",
            "car_id",
            "loan_id",
            name=op.f("uq_alert_snoozes_user_id"),
            postgresql_nulls_not_distinct=True,
        ),
    )
    op.create_index(op.f("ix_alert_snoozes_car_id"), "alert_snoozes", ["car_id"], unique=False)
    op.create_index(op.f("ix_alert_snoozes_loan_id"), "alert_snoozes", ["loan_id"], unique=False)
    op.add_column("cars", sa.Column("pickup_deadline", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("cars", "pickup_deadline")
    op.drop_index(op.f("ix_alert_snoozes_loan_id"), table_name="alert_snoozes")
    op.drop_index(op.f("ix_alert_snoozes_car_id"), table_name="alert_snoozes")
    op.drop_table("alert_snoozes")
