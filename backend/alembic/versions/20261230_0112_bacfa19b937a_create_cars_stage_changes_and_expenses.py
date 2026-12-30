"""create cars, stage changes and expenses

Revision ID: bacfa19b937a
Revises: 3f1c8a52d7e4
Create Date: 2026-12-30 01:12:10

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "bacfa19b937a"
down_revision: str | Sequence[str] | None = "3f1c8a52d7e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "cars",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("make", sa.Text(), nullable=False),
        sa.Column("model", sa.Text(), nullable=False),
        sa.Column("trim", sa.Text(), nullable=True),
        sa.Column("vin", sa.Text(), nullable=True),
        sa.Column("color", sa.Text(), nullable=True),
        sa.Column("mileage", sa.Integer(), nullable=True),
        sa.Column("body_type", sa.Text(), nullable=True),
        sa.Column("title_type", sa.Text(), nullable=True),
        sa.Column("auction_source", sa.Text(), nullable=True),
        sa.Column("lot_number", sa.Text(), nullable=True),
        sa.Column("location", sa.Text(), nullable=True),
        sa.Column("link", sa.Text(), nullable=True),
        sa.Column("damage_notes", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("stage", sa.Text(), nullable=False),
        sa.Column("auction_date", sa.Date(), nullable=True),
        sa.Column("max_bid_cents", sa.Integer(), nullable=True),
        sa.Column("purchase_price_cents", sa.Integer(), nullable=True),
        sa.Column("purchase_date", sa.Date(), nullable=True),
        sa.Column("asking_price_cents", sa.Integer(), nullable=True),
        sa.Column("listed_date", sa.Date(), nullable=True),
        sa.Column("listed_where", sa.Text(), nullable=True),
        sa.Column("sale_price_cents", sa.Integer(), nullable=True),
        sa.Column("sale_date", sa.Date(), nullable=True),
        sa.Column("buyer_name", sa.Text(), nullable=True),
        sa.Column("lost_sold_for_cents", sa.Integer(), nullable=True),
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
            "NOT stage IN ('bought', 'shipping', 'repair', 'listed', 'sold')"
            " OR (purchase_price_cents IS NOT NULL AND purchase_date IS NOT NULL)",
            name=op.f("ck_cars_purchased_has_purchase"),
        ),
        sa.CheckConstraint(
            "stage <> 'sold' OR (sale_price_cents IS NOT NULL AND sale_date IS NOT NULL)",
            name=op.f("ck_cars_sold_has_sale"),
        ),
        sa.CheckConstraint(
            "stage IN ('bidding', 'bought', 'shipping', 'repair', 'listed', 'sold', 'lost')",
            name=op.f("ck_cars_stage_known"),
        ),
        sa.CheckConstraint(
            "title_type IS NULL OR title_type IN ('clean', 'rebuilt', 'salvage', 'other')",
            name=op.f("ck_cars_title_type_known"),
        ),
        sa.CheckConstraint(
            "vin ~ '^([A-HJ-NPR-Z0-9]{17}|[A-Z0-9]{5,13})$'", name=op.f("ck_cars_vin_format")
        ),
        sa.CheckConstraint(
            "asking_price_cents >= 0", name=op.f("ck_cars_asking_price_not_negative")
        ),
        sa.CheckConstraint(
            "lost_sold_for_cents >= 0", name=op.f("ck_cars_lost_sold_for_not_negative")
        ),
        sa.CheckConstraint("max_bid_cents >= 0", name=op.f("ck_cars_max_bid_not_negative")),
        sa.CheckConstraint("mileage >= 0", name=op.f("ck_cars_mileage_not_negative")),
        sa.CheckConstraint(
            "purchase_price_cents >= 0", name=op.f("ck_cars_purchase_price_not_negative")
        ),
        sa.CheckConstraint("sale_price_cents >= 0", name=op.f("ck_cars_sale_price_not_negative")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_cars_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_cars")),
    )
    op.create_index(op.f("ix_cars_user_id"), "cars", ["user_id"])
    op.create_index(
        "uq_cars_user_id_vin",
        "cars",
        ["user_id", "vin"],
        unique=True,
        postgresql_where=sa.text("NOT stage IN ('lost', 'sold')"),
    )
    op.create_table(
        "expenses",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("category", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("vendor", sa.Text(), nullable=True),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("is_refund", sa.Boolean(), nullable=False),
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
            "category IN ('auction_fees', 'shipping', 'parts', 'labor', 'body_paint', 'tires',"
            " 'detailing', 'inspection_title', 'storage', 'fuel', 'insurance', 'advertising',"
            " 'selling_fees', 'other')",
            name=op.f("ck_expenses_category_known"),
        ),
        sa.CheckConstraint("amount_cents >= 0", name=op.f("ck_expenses_amount_not_negative")),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_expenses_car_id_cars"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_expenses")),
    )
    op.create_index(op.f("ix_expenses_car_id"), "expenses", ["car_id"])
    op.create_table(
        "stage_changes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("stage", sa.Text(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "stage IN ('bidding', 'bought', 'shipping', 'repair', 'listed', 'sold', 'lost')",
            name=op.f("ck_stage_changes_stage_known"),
        ),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_stage_changes_car_id_cars"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_stage_changes")),
    )
    op.create_index(op.f("ix_stage_changes_car_id"), "stage_changes", ["car_id"])


def downgrade() -> None:
    op.drop_table("stage_changes")
    op.drop_table("expenses")
    op.drop_table("cars")
