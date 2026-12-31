"""What a car needs in each stage, and which moves are allowed. See "Stages" in docs/domain.md."""

from collections import defaultdict
from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import set_committed_value

from app.models import PURCHASED_STAGES, Car, Stage, StageChange

# Between these stages a car can move forward, backward or skip stages.
WORKING_STAGES = (Stage.BOUGHT, Stage.SHIPPING, Stage.REPAIR, Stage.LISTED)


def with_stage_changes(db: Session, found: Iterable[Car]) -> list[Car]:
    """The cars with their stage changes loaded, in one query for all of them.

    Leaves out a car that was deleted after it was read, because a saved car always has a stage
    change. Read these last: everything read before them is then whole for the cars that are left.
    """
    cars = list(found)
    if not cars:
        return []
    changes: dict[int, list[StageChange]] = defaultdict(list)
    query = select(StageChange).where(StageChange.car_id.in_([car.id for car in cars]))
    for change in db.scalars(query.order_by(StageChange.date, StageChange.id)):
        changes[change.car_id].append(change)
    left = [car for car in cars if car.id in changes]
    for car in left:
        set_committed_value(car, "stage_changes", changes[car.id])
    return left


class MoveRefused(Exception):
    """A stage move the rules do not allow. The message says why, for the person using the app."""


def check_move(current: str, target: str) -> None:
    """Raise MoveRefused unless a car may move from the current stage to the target one.

    Sales have their own endpoint, so moves to and from sold are refused here.
    """
    if target == current:
        raise MoveRefused(f"The car is already in {target}.")
    if target == Stage.SOLD:
        raise MoveRefused("Record a sale to move a car to sold.")
    if current == Stage.SOLD:
        raise MoveRefused("Undo the sale to move a sold car back to listed.")
    if target == Stage.LOST and current != Stage.BIDDING:
        raise MoveRefused("Only a car in bidding can be lost.")
    if current == Stage.LOST and target != Stage.BIDDING:
        raise MoveRefused("A lost car can only go back to bidding.")
    if target == Stage.BIDDING and current != Stage.LOST:
        raise MoveRefused("Undo the win to move a bought car back to bidding.")


def field_problems(car: Car) -> dict[str, str]:
    """What is missing or out of place for the car's stage, by field name."""
    problems: dict[str, str] = {}
    bought = car.stage in PURCHASED_STAGES
    sold = car.stage == Stage.SOLD
    for field, needed in [
        ("purchase_price_cents", bought),
        ("purchase_date", bought),
        ("sale_price_cents", sold),
        ("sale_date", sold),
    ]:
        value = getattr(car, field)
        if needed and value is None:
            problems[field] = f"Required for a car in {car.stage}"
        elif not needed and value is not None:
            problems[field] = f"Not allowed for a car in {car.stage}"
    if not sold and car.buyer_name is not None:
        problems["buyer_name"] = f"Not allowed for a car in {car.stage}"
    if car.stage != Stage.LOST and car.lost_sold_for_cents is not None:
        problems["lost_sold_for_cents"] = "Only for a car that was lost"
    if car.purchase_date and car.sale_date and car.sale_date < car.purchase_date:
        problems["sale_date"] = "Cannot be before the purchase date"
    return problems
