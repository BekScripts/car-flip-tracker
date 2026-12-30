"""create paperwork items

Revision ID: 6469fcbea258
Revises: 4daa843f3545
Create Date: 2026-12-30 22:49:33

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "6469fcbea258"
down_revision: str | Sequence[str] | None = "4daa843f3545"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "paperwork_items",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("item", sa.Text(), nullable=True),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("date", sa.Date(), nullable=True),
        sa.Column("not_needed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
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
        sa.CheckConstraint(
            "item IS NULL OR item IN ('purchase_bill_of_sale', 'title_received', 'damage_photos',"
            " 'parts_receipts', 'rebuilt_inspection', 'rebuilt_title', 'lien_release',"
            " 'title_ready', 'sale_bill_of_sale', 'title_signed_over', 'plate_removed',"
            " 'notice_of_sale')",
            name=op.f("ck_paperwork_items_item_known"),
        ),
        sa.CheckConstraint(
            "(item IS NULL) <> (name IS NULL)", name=op.f("ck_paperwork_items_item_or_name")
        ),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 100", name=op.f("ck_paperwork_items_name_length")
        ),
        sa.CheckConstraint("char_length(note) <= 500", name=op.f("ck_paperwork_items_note_length")),
        sa.CheckConstraint(
            "date IS NULL OR NOT not_needed", name=op.f("ck_paperwork_items_done_or_not_needed")
        ),
        sa.ForeignKeyConstraint(
            ["car_id"],
            ["cars.id"],
            name=op.f("fk_paperwork_items_car_id_cars"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_paperwork_items")),
        sa.UniqueConstraint("car_id", "item", name=op.f("uq_paperwork_items_car_id")),
    )


def downgrade() -> None:
    op.drop_table("paperwork_items")
