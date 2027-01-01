"""create car notes, and move the text of each car into one

Revision ID: b41d7c0e5a92
Revises: 3779f08ec70b
Create Date: 2027-01-01 15:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b41d7c0e5a92"
down_revision: str | Sequence[str] | None = "3779f08ec70b"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """All of it or nothing. The text is copied exactly as it is, whatever its length, and only then
    is its column dropped."""
    op.execute("LOCK TABLE cars IN ACCESS EXCLUSIVE MODE")
    op.create_table(
        "car_notes",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("car_id", sa.Integer(), nullable=False),
        sa.Column("key", sa.Uuid(), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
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
            "char_length(body) >= 1 AND (key IS NULL OR char_length(body) <= 4000)",
            name=op.f("ck_car_notes_body_length"),
        ),
        sa.ForeignKeyConstraint(
            ["car_id"], ["cars.id"], name=op.f("fk_car_notes_car_id_cars"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_car_notes")),
        sa.UniqueConstraint(
            "car_id", "key", name="uq_car_notes_car_id_key", postgresql_nulls_not_distinct=True
        ),
    )
    op.execute(
        "INSERT INTO car_notes (car_id, body, created_at, updated_at)"
        " SELECT id, notes, created_at, created_at FROM cars"
        " WHERE notes ~ '[^[:space:]]' ORDER BY id"
    )
    op.drop_column("cars", "notes")


def downgrade() -> None:
    """Refused while there are notes written since, because a car has room for only one text. The
    others go back as they are now, so a deleted one stays deleted."""
    op.execute("LOCK TABLE cars, car_notes IN ACCESS EXCLUSIVE MODE")
    written = (
        op.get_bind()
        .execute(sa.text("SELECT count(*) FROM car_notes WHERE key IS NOT NULL"))
        .scalar_one()
    )
    if written:
        raise RuntimeError(
            f"The table car_notes has notes that the version before cannot keep: {written}."
            " Nothing was changed."
        )
    op.add_column("cars", sa.Column("notes", sa.Text(), nullable=True))
    op.execute("UPDATE cars SET notes = body FROM car_notes WHERE car_id = cars.id")
    op.drop_table("car_notes")
