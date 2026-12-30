"""link loan payoffs to the sale they came with

Revision ID: 875458c302db
Revises: 5506b10159c0
Create Date: 2026-12-30 05:35:40

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "875458c302db"
down_revision: str | Sequence[str] | None = "5506b10159c0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("loan_payments", sa.Column("sale_stage_change_id", sa.Integer(), nullable=True))
    op.add_column(
        "loan_payments",
        sa.Column("changed_by_owner", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_index(
        op.f("ix_loan_payments_sale_stage_change_id"),
        "loan_payments",
        ["sale_stage_change_id"],
        unique=False,
    )
    op.create_foreign_key(
        op.f("fk_loan_payments_sale_stage_change_id_stage_changes"),
        "loan_payments",
        "stage_changes",
        ["sale_stage_change_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_check_constraint(
        op.f("ck_loan_payments_sale_payoff_for_one_car"),
        "loan_payments",
        "sale_stage_change_id IS NULL OR car_id IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_loan_payments_sale_payoff_for_one_car"), "loan_payments", type_="check"
    )
    op.drop_constraint(
        op.f("fk_loan_payments_sale_stage_change_id_stage_changes"),
        "loan_payments",
        type_="foreignkey",
    )
    op.drop_index(op.f("ix_loan_payments_sale_stage_change_id"), table_name="loan_payments")
    op.drop_column("loan_payments", "changed_by_owner")
    op.drop_column("loan_payments", "sale_stage_change_id")
