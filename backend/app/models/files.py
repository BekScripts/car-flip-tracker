"""Photos and PDFs of an expense, and photos of a car. The rules are in docs/domain.md."""

import datetime as dt
import uuid
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, one_of


class MediaType(StrEnum):
    # Every photo is made again as a JPEG.
    PHOTO = "image/jpeg"
    PDF = "application/pdf"


class StoredFile(Base):
    """One file on disk, in app/files.py. It never changes once it is saved."""

    __tablename__ = "files"
    __table_args__ = (
        # Also the index of user_id, as its first column.
        UniqueConstraint("user_id", "key", name="uq_files_user_id_key"),
        CheckConstraint("num_nonnulls(expense_id, car_id) = 1", name="one_parent"),
        CheckConstraint(one_of("media_type", MediaType), name="media_type_known"),
        CheckConstraint(
            f"car_id IS NULL OR media_type = '{MediaType.PHOTO}'", name="car_has_photos"
        ),
        CheckConstraint(
            "num_nonnulls(small_size_bytes, small_sha256, width, height)"
            f" = CASE WHEN media_type = '{MediaType.PHOTO}' THEN 4 ELSE 0 END",
            name="photo_has_small",
        ),
        CheckConstraint("size_bytes > 0", name="size_positive"),
        CheckConstraint("small_size_bytes > 0", name="small_size_positive"),
        CheckConstraint("width > 0 AND height > 0", name="photo_size_positive"),
        # It is a file name, so it can never lead out of its folder.
        CheckConstraint("stored_name ~ '^[0-9a-f]{32}$'", name="stored_name_format"),
        CheckConstraint(
            "char_length(original_name) BETWEEN 1 AND 200", name="original_name_length"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expense_id: Mapped[int | None] = mapped_column(
        ForeignKey("expenses.id", ondelete="CASCADE"), index=True
    )
    car_id: Mapped[int | None] = mapped_column(
        ForeignKey("cars.id", ondelete="CASCADE"), index=True
    )
    # Made by the browser, so that sending the same file again never adds it twice.
    key: Mapped[uuid.UUID]
    stored_name: Mapped[str] = mapped_column(Text, unique=True)
    media_type: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int]
    sha256: Mapped[str] = mapped_column(Text)
    # Only for a photo.
    small_size_bytes: Mapped[int | None]
    small_sha256: Mapped[str | None] = mapped_column(Text)
    width: Mapped[int | None]
    height: Mapped[int | None]
    original_name: Mapped[str] = mapped_column(Text)
    created_at: Mapped[dt.datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]:
        return cls.user_id == user_id
