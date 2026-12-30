"""create overhead and overhead amount changes

Revision ID: 04bec1726cd6
Revises: 875458c302db
Create Date: 2026-12-30 07:34:29

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "04bec1726cd6"
down_revision: str | Sequence[str] | None = "875458c302db"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "overhead",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("category", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("vendor", sa.Text(), nullable=True),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("repeat", sa.Text(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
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
            "category IN ('license_bond', 'insurance', 'rent_lot', 'tools_equipment',"
            " 'advertising', 'software', 'fuel_travel', 'phone_internet', 'accounting_legal',"
            " 'lost_bids', 'other')",
            name=op.f("ck_overhead_category_known"),
        ),
        sa.CheckConstraint(
            "repeat IS NULL OR repeat IN ('monthly', 'yearly')",
            name=op.f("ck_overhead_repeat_known"),
        ),
        sa.CheckConstraint("amount_cents >= 0", name=op.f("ck_overhead_amount_not_negative")),
        sa.CheckConstraint(
            "end_date IS NULL OR end_date >= date",
            name=op.f("ck_overhead_end_date_not_before_date"),
        ),
        sa.CheckConstraint(
            "end_date IS NULL OR repeat IS NOT NULL",
            name=op.f("ck_overhead_end_date_only_repeating"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_overhead_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_overhead")),
    )
    op.create_index(op.f("ix_overhead_user_id"), "overhead", ["user_id"], unique=False)
    op.create_table(
        "overhead_amount_changes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("overhead_id", sa.Integer(), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.CheckConstraint(
            "amount_cents >= 0", name=op.f("ck_overhead_amount_changes_amount_not_negative")
        ),
        sa.ForeignKeyConstraint(
            ["overhead_id"],
            ["overhead.id"],
            name=op.f("fk_overhead_amount_changes_overhead_id_overhead"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_overhead_amount_changes")),
        sa.UniqueConstraint(
            "overhead_id", "starts_on", name=op.f("uq_overhead_amount_changes_overhead_id")
        ),
    )
    op.create_index(
        op.f("ix_overhead_amount_changes_overhead_id"),
        "overhead_amount_changes",
        ["overhead_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_overhead_amount_changes_overhead_id"), table_name="overhead_amount_changes"
    )
    op.drop_table("overhead_amount_changes")
    op.drop_index(op.f("ix_overhead_user_id"), table_name="overhead")
    op.drop_table("overhead")
