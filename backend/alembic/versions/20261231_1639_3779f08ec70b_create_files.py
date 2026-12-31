"""create files

Revision ID: 3779f08ec70b
Revises: 1ec27d8fe289
Create Date: 2026-12-31 16:39:54.439133

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "3779f08ec70b"
down_revision: str | Sequence[str] | None = "1ec27d8fe289"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "files",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("expense_id", sa.Integer(), nullable=True),
        sa.Column("car_id", sa.Integer(), nullable=True),
        sa.Column("key", sa.Uuid(), nullable=False),
        sa.Column("stored_name", sa.Text(), nullable=False),
        sa.Column("media_type", sa.Text(), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.Text(), nullable=False),
        sa.Column("small_size_bytes", sa.Integer(), nullable=True),
        sa.Column("small_sha256", sa.Text(), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("original_name", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "car_id IS NULL OR media_type = 'image/jpeg'", name=op.f("ck_files_car_has_photos")
        ),
        sa.CheckConstraint(
            "media_type IN ('image/jpeg', 'application/pdf')",
            name=op.f("ck_files_media_type_known"),
        ),
        sa.CheckConstraint(
            "num_nonnulls(small_size_bytes, small_sha256, width, height)"
            " = CASE WHEN media_type = 'image/jpeg' THEN 4 ELSE 0 END",
            name=op.f("ck_files_photo_has_small"),
        ),
        sa.CheckConstraint(
            "stored_name ~ '^[0-9a-f]{32}$'", name=op.f("ck_files_stored_name_format")
        ),
        sa.CheckConstraint(
            "char_length(original_name) BETWEEN 1 AND 200",
            name=op.f("ck_files_original_name_length"),
        ),
        sa.CheckConstraint(
            "num_nonnulls(expense_id, car_id) = 1", name=op.f("ck_files_one_parent")
        ),
        sa.CheckConstraint("size_bytes > 0", name=op.f("ck_files_size_positive")),
        sa.CheckConstraint("small_size_bytes > 0", name=op.f("ck_files_small_size_positive")),
        sa.CheckConstraint("width > 0 AND height > 0", name=op.f("ck_files_photo_size_positive")),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_files_car_id_cars"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["expense_id"],
            ["expenses.id"],
            name=op.f("fk_files_expense_id_expenses"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_files_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_files")),
        sa.UniqueConstraint("stored_name", name=op.f("uq_files_stored_name")),
        sa.UniqueConstraint("user_id", "key", name="uq_files_user_id_key"),
    )
    op.create_index(op.f("ix_files_car_id"), "files", ["car_id"], unique=False)
    op.create_index(op.f("ix_files_expense_id"), "files", ["expense_id"], unique=False)


def downgrade() -> None:
    """Refused while there are files, because without their rows nobody can find them again."""
    op.execute("LOCK TABLE files IN ACCESS EXCLUSIVE MODE")
    if op.get_bind().execute(sa.text("SELECT count(*) FROM files")).scalar_one():
        raise RuntimeError("The table files has rows. Delete the files in the app first.")
    op.drop_index(op.f("ix_files_expense_id"), table_name="files")
    op.drop_index(op.f("ix_files_car_id"), table_name="files")
    op.drop_table("files")
