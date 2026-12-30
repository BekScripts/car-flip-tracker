"""create dealer licenses

Revision ID: 4daa843f3545
Revises: 04bec1726cd6
Create Date: 2026-12-30 21:35:49

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4daa843f3545"
down_revision: str | Sequence[str] | None = "04bec1726cd6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "dealer_licenses",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("number", sa.Text(), nullable=False),
        sa.Column("expiry_date", sa.Date(), nullable=False),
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
            "char_length(number) BETWEEN 1 AND 50", name=op.f("ck_dealer_licenses_number_length")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_dealer_licenses_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_dealer_licenses")),
    )


def downgrade() -> None:
    op.drop_table("dealer_licenses")
