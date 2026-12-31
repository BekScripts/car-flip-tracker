"""Loading business records for the logged-in user. Every business record belongs to a user."""

from typing import Protocol

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, Select, select
from sqlalchemy.orm import Mapped, Session


class Owned(Protocol):
    id: Mapped[int]

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]: ...


def _owned[T: Owned](model: type[T], row_id: int, user_id: int) -> Select[tuple[T]]:
    return select(model).where(model.id == row_id, model.owned_by(user_id))


def _found_or_404[T](row: T | None) -> T:
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return row


def get_owned_or_404[T: Owned](db: Session, model: type[T], row_id: int, user_id: int) -> T:
    """Load a row by id. Another user's row is a 404 too, so its existence is not given away."""
    return _found_or_404(db.scalar(_owned(model, row_id, user_id)))


def lock_owned_or_404[T: Owned](db: Session, model: type[T], row_id: int, user_id: int) -> T:
    """Load a row like get_owned_or_404, and hold it until the transaction ends.

    For a route that checks the row before changing it. Another request that locks the same row
    waits, then sees what this one saved, so two changes at the same moment cannot both pass the
    checks. Lock it before reading anything else, so that two such routes never wait for each other.
    Routes that only read never lock.
    """
    # Fresh values, in case the row was loaded before it was locked.
    query = (
        _owned(model, row_id, user_id).with_for_update().execution_options(populate_existing=True)
    )
    return _found_or_404(db.scalar(query))
