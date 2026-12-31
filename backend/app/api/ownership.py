"""Loading business records for the logged-in user. Every business record belongs to a user."""

from collections.abc import Iterable
from typing import Protocol

from fastapi import HTTPException, status
from sqlalchemy import ColumnElement, Select, select
from sqlalchemy.orm import Mapped, Session

from app.api.fields import MAX_INTEGER
from app.models import User


class Owned(Protocol):
    id: Mapped[int]

    @classmethod
    def owned_by(cls, user_id: int) -> ColumnElement[bool]: ...


def _found_or_404[T](row: T | None) -> T:
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return row


def possible_ids(row_ids: Iterable[int]) -> list[int]:
    """Leave out an id that no row can have, which the database would refuse to compare."""
    return [row_id for row_id in row_ids if 0 < row_id <= MAX_INTEGER]


def _owned_or_404[T: Owned](model: type[T], row_id: int, user_id: int) -> Select[tuple[T]]:
    """The query for a row by id. A 404 right away for an id that no row can have."""
    possible = first_or_404(possible_ids([row_id]))
    return select(model).where(model.id == possible, model.owned_by(user_id))


def get_owned_or_404[T: Owned](db: Session, model: type[T], row_id: int, user_id: int) -> T:
    """Load a row by id. Another user's row is a 404 too, so its existence is not given away."""
    return _found_or_404(db.scalar(_owned_or_404(model, row_id, user_id)))


def first_or_404[T](rows: Iterable[T]) -> T:
    """The row that is left, or a 404 when it was left out, as by with_stage_changes."""
    return _found_or_404(next(iter(rows), None))


def _locked[T: Owned](query: Select[tuple[T]]) -> Select[tuple[T]]:
    # Fresh values, in case a row was loaded before it was locked.
    return query.with_for_update().execution_options(populate_existing=True)


def lock_owned_or_404[T: Owned](db: Session, model: type[T], row_id: int, user_id: int) -> T:
    """Load a row like get_owned_or_404, and hold it until the transaction ends.

    For a route that checks the row before changing it. Another request that locks the same row
    waits, then sees what this one saved, so two changes at the same moment cannot both pass the
    checks. Lock it before reading anything else, so that two such routes never wait for each other.
    Routes that only read never lock.

    A route that adds or changes something of a car or a loan locks that car or loan. With more than
    one, always the cars first and then the loans, each in the order of the id, as lock_owned does.

    A route that adds a file also holds the lock of app/files.py before the car, and the user after
    it, with lock_user.
    """
    return _found_or_404(db.scalar(_locked(_owned_or_404(model, row_id, user_id))))


def lock_owned[T: Owned](db: Session, model: type[T], row_ids: Iterable[int], user_id: int) -> None:
    """Hold several rows like lock_owned_or_404, in the order of the id whatever order they are
    given in, so that two requests for the same rows never wait for each other.

    A row that is not there is left out, because the route has its own answer for it.
    """
    query = select(model).where(model.id.in_(possible_ids(row_ids)), model.owned_by(user_id))
    db.scalars(_locked(query.order_by(model.id))).all()


def lock_user(db: Session, user_id: int) -> None:
    """Hold what counts for all cars together, such as the size of all files.

    Adding other records does not wait for it. Only after the cars: whoever holds a user never locks
    a car after it.
    """
    db.execute(select(User.id).where(User.id == user_id).with_for_update(key_share=True))


def lock_child_or_404[T: Owned, P: Owned](
    db: Session,
    model: type[T],
    row_id: int,
    parent: type[P],
    parent_id: Mapped[int] | ColumnElement[int],
    user_id: int,
) -> T:
    """Load a row that belongs to a car or a loan, such as an expense, and hold that car or loan.

    parent_id is the column of the row, or the SQL, with the id of its parent. It never changes.
    The row is loaded once its parent is held, so it is a 404 when it was deleted meanwhile, also on
    its own.
    """
    query = _owned_or_404(model, row_id, user_id).with_only_columns(parent_id)
    lock_owned_or_404(db, parent, _found_or_404(db.scalar(query)), user_id)
    return get_owned_or_404(db, model, row_id, user_id)
