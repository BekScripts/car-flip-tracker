"""Loading business records for the logged-in user. Every business record belongs to a user."""

from typing import Protocol

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import Mapped, Session


class Owned(Protocol):
    id: Mapped[int]

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]: ...


def get_owned_or_404[T: Owned](db: Session, model: type[T], row_id: int, user_id: int) -> T:
    """Load a row by id. Another user's row is a 404 too, so its existence is not given away."""
    row = db.scalar(select(model).where(model.id == row_id, model.owned_by(user_id)))
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return row
