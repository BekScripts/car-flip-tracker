"""create offers

Revision ID: 198d713a169e
Revises: 6469fcbea258
Create Date: 2026-12-31 00:09:36

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "198d713a169e"
down_revision: str | Sequence[str] | None = "6469fcbea258"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "offers",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("buyer_name", sa.Text(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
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
        sa.CheckConstraint("amount_cents >= 1", name=op.f("ck_offers_amount_positive")),
        sa.CheckConstraint(
            "char_length(buyer_name) BETWEEN 1 AND 100", name=op.f("ck_offers_buyer_name_length")
        ),
        sa.CheckConstraint(
            "char_length(note) BETWEEN 1 AND 500", name=op.f("ck_offers_note_length")
        ),
        sa.CheckConstraint(
            "char_length(phone) BETWEEN 1 AND 40", name=op.f("ck_offers_phone_length")
        ),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_offers_car_id_cars"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_offers")),
    )
    op.create_index(op.f("ix_offers_car_id"), "offers", ["car_id"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_offers_car_id"), table_name="offers")
    op.drop_table("offers")
