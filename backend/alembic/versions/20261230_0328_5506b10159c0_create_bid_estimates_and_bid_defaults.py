"""create bid estimates and bid defaults

Revision ID: 5506b10159c0
Revises: f5b7c94596b9
Create Date: 2026-12-30 03:28:49

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "5506b10159c0"
down_revision: str | Sequence[str] | None = "f5b7c94596b9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "bid_defaults",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("auction_fee_basis_points", sa.Integer(), nullable=False),
        sa.Column("auction_fee_fixed_cents", sa.Integer(), nullable=False),
        sa.Column("target_profit_cents", sa.Integer(), nullable=True),
        sa.Column("target_profit_basis_points", sa.Integer(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(target_profit_cents IS NULL) <> (target_profit_basis_points IS NULL)",
            name=op.f("ck_bid_defaults_one_target"),
        ),
        sa.CheckConstraint(
            "auction_fee_basis_points >= 0",
            name=op.f("ck_bid_defaults_auction_fee_basis_points_not_negative"),
        ),
        sa.CheckConstraint(
            "auction_fee_fixed_cents >= 0",
            name=op.f("ck_bid_defaults_auction_fee_fixed_cents_not_negative"),
        ),
        sa.CheckConstraint(
            "target_profit_basis_points >= 0",
            name=op.f("ck_bid_defaults_target_profit_basis_points_not_negative"),
        ),
        sa.CheckConstraint(
            "target_profit_cents >= 0",
            name=op.f("ck_bid_defaults_target_profit_cents_not_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_bid_defaults_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_bid_defaults")),
    )
    op.create_table(
        "bid_estimates",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("expected_sale_price_cents", sa.Integer(), nullable=True),
        sa.Column("repairs_cents", sa.Integer(), nullable=False),
        sa.Column("shipping_cents", sa.Integer(), nullable=False),
        sa.Column("selling_costs_cents", sa.Integer(), nullable=False),
        sa.Column("other_costs_cents", sa.Integer(), nullable=False),
        sa.Column("auction_fee_basis_points", sa.Integer(), nullable=False),
        sa.Column("auction_fee_fixed_cents", sa.Integer(), nullable=False),
        sa.Column("target_profit_cents", sa.Integer(), nullable=True),
        sa.Column("target_profit_basis_points", sa.Integer(), nullable=True),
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
            "(target_profit_cents IS NULL) <> (target_profit_basis_points IS NULL)",
            name=op.f("ck_bid_estimates_one_target"),
        ),
        sa.CheckConstraint(
            "auction_fee_basis_points >= 0",
            name=op.f("ck_bid_estimates_auction_fee_basis_points_not_negative"),
        ),
        sa.CheckConstraint(
            "auction_fee_fixed_cents >= 0",
            name=op.f("ck_bid_estimates_auction_fee_fixed_cents_not_negative"),
        ),
        sa.CheckConstraint(
            "expected_sale_price_cents >= 0",
            name=op.f("ck_bid_estimates_expected_sale_price_cents_not_negative"),
        ),
        sa.CheckConstraint(
            "other_costs_cents >= 0", name=op.f("ck_bid_estimates_other_costs_cents_not_negative")
        ),
        sa.CheckConstraint(
            "repairs_cents >= 0", name=op.f("ck_bid_estimates_repairs_cents_not_negative")
        ),
        sa.CheckConstraint(
            "selling_costs_cents >= 0",
            name=op.f("ck_bid_estimates_selling_costs_cents_not_negative"),
        ),
        sa.CheckConstraint(
            "shipping_cents >= 0", name=op.f("ck_bid_estimates_shipping_cents_not_negative")
        ),
        sa.CheckConstraint(
            "target_profit_basis_points >= 0",
            name=op.f("ck_bid_estimates_target_profit_basis_points_not_negative"),
        ),
        sa.CheckConstraint(
            "target_profit_cents >= 0",
            name=op.f("ck_bid_estimates_target_profit_cents_not_negative"),
        ),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_bid_estimates_car_id_cars"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_bid_estimates")),
        sa.UniqueConstraint("car_id", name=op.f("uq_bid_estimates_car_id")),
    )


def downgrade() -> None:
    op.drop_table("bid_estimates")
    op.drop_table("bid_defaults")
