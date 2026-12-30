from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.comparison import RepairsFigure, repairs_figure
from app.db import get_engine
from app.models import Car, Stage, User
from tests.conftest import PASSWORD
from tests.factories import make_car, make_expense, make_loan, make_user

# The worked examples below all use these estimates, saved for the car:
#   Expected sale price $12,000.00. Repairs $1,500.00, shipping $500.00, selling costs $200.00 and
#   other costs $100.00. Auction fees 10% of the bid + $100.00.
# The factory buys every car for $8,500.00, so the estimated auction fees are $950.00 and:
#   Planned total cost: 8,500.00 + 950.00 + 2,300.00 = $11,750.00
#   Planned profit:     12,000.00 - 11,750.00        =    $250.00
ESTIMATES: dict[str, Any] = {
    "expected_sale_price_cents": 1_200_000,
    "repairs_cents": 150_000,
    "shipping_cents": 50_000,
    "selling_costs_cents": 20_000,
    "other_costs_cents": 10_000,
    "auction_fee_basis_points": 1_000,
    "auction_fee_fixed_cents": 10_000,
    "target_profit_cents": 200_000,
}
# Every expense exactly as estimated: $3,250.00.
AS_PLANNED = {
    "auction_fees": 95_000,
    "shipping": 50_000,
    "parts": 150_000,
    "selling_fees": 20_000,
    "storage": 10_000,
}


def save_estimates(client: TestClient, car: Car, **fields: Any) -> None:
    response = client.put(f"/api/cars/{car.id}/bid-estimates", json=ESTIMATES | fields)
    assert response.status_code == 200, response.json()


def add_expenses(db: Session, car: Car, expenses: dict[str, int]) -> None:
    for category, cents in expenses.items():
        make_expense(db, car, category=category, amount_cents=cents)


def comparison(client: TestClient, car: Car) -> dict[str, Any]:
    response = client.get(f"/api/cars/{car.id}/comparison")
    assert response.status_code == 200, response.json()
    return response.json()


def group(group: str, estimate: int | None, actual: int) -> dict[str, Any]:
    """A group as the API gives it."""
    return {
        "group": group,
        "estimate_cents": estimate,
        "actual_cents": actual,
        "difference_cents": None if estimate is None else actual - estimate,
        "over": None if estimate is None else actual > estimate,
    }


def groups_of(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["group"]: row for row in body["groups"]}


# One car


def test_a_partly_finished_car(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    save_estimates(client, car)
    # Fees as estimated, shipping $120.00 over, and only $400.00 of the repairs so far.
    add_expenses(db, car, {"auction_fees": 95_000, "shipping": 62_000, "parts": 40_000})

    body = comparison(client, car)

    assert body == {
        "saved_estimates": True,
        "groups": [
            group("auction_fees", 95_000, 95_000),
            group("shipping", 50_000, 62_000),
            group("repairs", 150_000, 40_000),
            group("selling", 20_000, 0),
            group("other", 10_000, 0),
        ],
        "purchase_price_cents": 850_000,
        "loan_cost_cents": 0,
        "expected_sale_price_cents": 1_200_000,
        "sale_price_cents": None,
        "sale_price_difference_cents": None,
        "planned_profit_cents": 25_000,
        "profit_cents": None,
        "profit_difference_cents": None,
        # 12,000.00 - 8,500.00 - (950.00 + 620.00 + 1,500.00 + 200.00 + 100.00): the shipping over
        # the plan lowers it, and the repairs, selling and other costs not spent yet still count.
        "expected_profit_cents": 13_000,
    }


def test_over_in_one_group_and_under_in_another(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner, Stage.LISTED)
    save_estimates(client, car)
    add_expenses(db, car, AS_PLANNED | {"shipping": 50_001, "parts": 149_999})

    shipping, repairs = (
        groups_of(comparison(client, car))[name] for name in ("shipping", "repairs")
    )

    assert (shipping["difference_cents"], shipping["over"]) == (1, True)
    assert (repairs["difference_cents"], repairs["over"]) == (-1, False)


def test_exactly_on_the_estimate_is_not_over(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    save_estimates(client, car)
    add_expenses(db, car, AS_PLANNED)

    body = comparison(client, car)

    assert all(row["difference_cents"] == 0 and row["over"] is False for row in body["groups"])
    # Everything is spent as planned, so the expected profit is the planned one.
    assert body["expected_profit_cents"] == body["planned_profit_cents"] == 25_000


def test_refunds_below_0_are_not_over(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    save_estimates(client, car, selling_costs_cents=0)
    # Parts sold off the car for more than they cost, and a refunded listing fee.
    make_expense(db, car, category="parts", amount_cents=10_000)
    make_expense(db, car, category="parts", amount_cents=30_000, is_refund=True)
    make_expense(db, car, category="advertising", amount_cents=5_000, is_refund=True)

    body = comparison(client, car)

    by_group = groups_of(body)
    assert by_group["repairs"] == group("repairs", 150_000, -20_000)
    assert by_group["selling"] == group("selling", 0, -5_000)
    assert by_group["selling"]["over"] is False
    # The estimates still count in full, since the larger of each pair is the estimate:
    # 12,000.00 - 8,500.00 - (950.00 + 500.00 + 1,500.00 + 0 + 100.00).
    assert body["expected_profit_cents"] == 45_000


def test_fees_at_the_price_paid_round_half_up(client: TestClient, owner: User, db: Session) -> None:
    # 12.5% of $8,500.04 is $1,062.505, which rounds up to $1,062.51.
    car = make_car(db, owner, Stage.BOUGHT, purchase_price_cents=850_004)
    save_estimates(client, car, auction_fee_basis_points=1_250)

    body = comparison(client, car)

    assert groups_of(body)["auction_fees"]["estimate_cents"] == 116_251
    # 12,000.00 - (8,500.04 + 1,162.51 + 2,300.00), as the bid figures give it.
    at = client.get(f"/api/cars/{car.id}/bid-estimates/at", params={"bid_cents": 850_004}).json()
    assert body["planned_profit_cents"] == at["profit_cents"] == 3_745


def test_no_saved_estimates_while_defaults_exist(
    client: TestClient, owner: User, db: Session
) -> None:
    defaults = {"auction_fee_basis_points": 1_250, "auction_fee_fixed_cents": 8_900}
    client.put("/api/bid-defaults", json=defaults | {"target_profit_basis_points": 2_000})
    car = make_car(db, owner, Stage.REPAIR)
    add_expenses(db, car, {"auction_fees": 95_000, "parts": 40_000})

    body = comparison(client, car)

    assert body == {
        "saved_estimates": False,
        "groups": [
            group("auction_fees", None, 95_000),
            group("shipping", None, 0),
            group("repairs", None, 40_000),
            group("selling", None, 0),
            group("other", None, 0),
        ],
        "purchase_price_cents": 850_000,
        "loan_cost_cents": 0,
        "expected_sale_price_cents": None,
        "sale_price_cents": None,
        "sale_price_difference_cents": None,
        "planned_profit_cents": None,
        "profit_cents": None,
        "profit_difference_cents": None,
        "expected_profit_cents": None,
    }


def test_no_expected_sale_price(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.SOLD)
    save_estimates(client, car, expected_sale_price_cents=None)
    add_expenses(db, car, AS_PLANNED)

    body = comparison(client, car)

    assert groups_of(body)["auction_fees"] == group("auction_fees", 95_000, 95_000)
    assert body["expected_sale_price_cents"] is None
    assert body["sale_price_cents"] == 1_250_000
    assert body["sale_price_difference_cents"] is None
    assert body["planned_profit_cents"] is None
    assert body["profit_cents"] == 1_250_000 - 850_000 - 325_000
    assert body["profit_difference_cents"] is None
    assert body["expected_profit_cents"] is None


def test_a_car_with_a_loan(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.REPAIR)
    save_estimates(client, car)
    add_expenses(db, car, AS_PLANNED)
    make_loan(db, owner, {car: 600_000})

    body = comparison(client, car)

    # The same loan cost as the car's results, and never the principal.
    results = client.get(f"/api/cars/{car.id}/results").json()
    loan_cost = next(row for row in results["cost_groups"] if row["group"] == "loan")["total_cents"]
    # At least the $150.00 of lender fees, and the interest since March 3.
    assert body["loan_cost_cents"] == loan_cost > 15_000
    # The planned profit leaves out loan cost, and the expected profit counts it so far.
    assert body["planned_profit_cents"] == 25_000
    assert body["expected_profit_cents"] == 25_000 - loan_cost


@pytest.mark.parametrize(
    ("sale_price", "difference"),
    [(1_250_000, 50_000), (1_100_000, -100_000)],
    ids=["more", "less"],
)
def test_a_car_sold_for_more_or_less_than_expected(
    client: TestClient, owner: User, db: Session, sale_price: int, difference: int
) -> None:
    car = make_car(db, owner, Stage.SOLD, sale_price_cents=sale_price)
    save_estimates(client, car)
    add_expenses(db, car, AS_PLANNED)

    body = comparison(client, car)

    assert body["expected_sale_price_cents"] == 1_200_000
    assert body["sale_price_cents"] == sale_price
    assert body["sale_price_difference_cents"] == difference
    assert body["planned_profit_cents"] == 25_000
    # Every cost as planned, so the profit is off by as much as the sale price.
    assert body["profit_cents"] == sale_price - 1_175_000
    assert body["profit_difference_cents"] == difference
    assert body["expected_profit_cents"] is None


def test_an_undone_sale(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.LISTED)
    save_estimates(client, car)
    add_expenses(db, car, AS_PLANNED)
    sale = {"sale_price_cents": 1_300_000, "sale_date": "2026-05-15"}
    assert client.post(f"/api/cars/{car.id}/sale", json=sale).status_code == 200
    assert comparison(client, car)["profit_difference_cents"] == 100_000

    assert client.delete(f"/api/cars/{car.id}/sale").status_code == 200
    body = comparison(client, car)

    assert body["sale_price_cents"] is None
    assert body["sale_price_difference_cents"] is None
    assert body["profit_cents"] is None
    assert body["profit_difference_cents"] is None
    assert body["expected_profit_cents"] == 25_000


@pytest.mark.parametrize("stage", [Stage.BIDDING, Stage.LOST])
def test_a_car_not_bought_has_no_comparison(
    client: TestClient, owner: User, db: Session, stage: Stage
) -> None:
    car = make_car(db, owner, stage)
    save_estimates(client, car)

    response = client.get(f"/api/cars/{car.id}/comparison")

    assert response.status_code == 409
    assert response.json() == client.get(f"/api/cars/{car.id}/results").json()


def test_only_the_users_own_cars(client: TestClient, owner: User, db: Session) -> None:
    other = make_car(db, make_user(db), Stage.REPAIR)

    assert client.get(f"/api/cars/{other.id}/comparison").status_code == 404


def test_needs_a_login(client: TestClient, db: Session) -> None:
    car = make_car(db, make_user(db), Stage.REPAIR)

    assert client.get(f"/api/cars/{car.id}/comparison").status_code == 401
    assert client.get("/api/comparison/repairs").status_code == 401


# Repairs over the sold cars


def test_repairs_figure_needs_3_cars() -> None:
    assert repairs_figure([(100_000, 130_000), (200_000, 150_000)]) == RepairsFigure(
        average_difference_cents=None, share_basis_points=None, cars=2
    )


def test_repairs_figure_of_3_cars() -> None:
    # Off by +$300.00, -$500.00 and +$100.00: -$100.00 in all, on $3,500.00 of estimates.
    figure = repairs_figure([(100_000, 130_000), (200_000, 150_000), (50_000, 60_000)])

    # -10,000 / 3 = -3,333.33 cents, and -10,000 / 350,000 = -2.857%: both rounded at the end.
    assert figure == RepairsFigure(average_difference_cents=-3_333, share_basis_points=-286, cars=3)


def test_repairs_figure_rounds_half_up() -> None:
    # 2 cents over 4 cars is 0.5 cent each, and 2 / 40,000 of the estimates is 0.5 basis points.
    over = [(10_000, 10_002), (10_000, 10_001), (10_000, 9_999), (10_000, 10_000)]
    under = [(estimate, 2 * estimate - spent) for estimate, spent in over]

    assert repairs_figure(over) == RepairsFigure(
        average_difference_cents=1, share_basis_points=1, cars=4
    )
    # Below 0 rounds like above it.
    assert repairs_figure(under) == RepairsFigure(
        average_difference_cents=-1, share_basis_points=-1, cars=4
    )


def test_a_repair_estimate_of_0_does_not_count() -> None:
    figure = repairs_figure([(0, 50_000), (100_000, 100_000), (100_000, 100_000)])

    assert figure == RepairsFigure(average_difference_cents=None, share_basis_points=None, cars=2)


def sold_with_repairs(
    client: TestClient, db: Session, owner: User, estimate: int, spent: int, **fields: Any
) -> Car:
    car = make_car(db, owner, Stage.SOLD, **fields)
    save_estimates(client, car, repairs_cents=estimate)
    make_expense(db, car, category="labor", amount_cents=spent)
    return car


def test_repairs_over_2_sold_cars(client: TestClient, owner: User, db: Session) -> None:
    sold_with_repairs(client, db, owner, 100_000, 130_000)
    sold_with_repairs(client, db, owner, 200_000, 150_000)

    response = client.get("/api/comparison/repairs")

    assert response.status_code == 200
    assert response.json() == {
        "average_difference_cents": None,
        "share_basis_points": None,
        "cars": 2,
    }


def test_repairs_over_3_sold_cars(client: TestClient, owner: User, db: Session) -> None:
    sold_with_repairs(client, db, owner, 100_000, 130_000)
    sold_with_repairs(client, db, owner, 200_000, 150_000)
    sold_with_repairs(client, db, owner, 50_000, 60_000)
    # None of these count: a repair estimate of 0, a car not sold yet, and one without saved
    # estimates.
    sold_with_repairs(client, db, owner, 0, 90_000)
    unsold = make_car(db, owner, Stage.LISTED)
    save_estimates(client, unsold)
    make_expense(db, unsold, category="labor", amount_cents=90_000)
    make_expense(db, make_car(db, owner, Stage.SOLD), category="labor", amount_cents=90_000)

    assert client.get("/api/comparison/repairs").json() == {
        "average_difference_cents": -3_333,
        "share_basis_points": -286,
        "cars": 3,
    }


def test_repairs_of_another_user_do_not_count(client: TestClient, owner: User, db: Session) -> None:
    other_client = TestClient(client.app, base_url=str(client.base_url), headers=client.headers)
    someone = make_user(db)
    login = {"email": someone.email, "password": PASSWORD}
    assert other_client.post("/api/auth/login", json=login).status_code == 200
    for _ in range(3):
        sold_with_repairs(other_client, db, someone, 100_000, 200_000)
    sold_with_repairs(client, db, owner, 100_000, 100_000)

    mine = client.get("/api/comparison/repairs").json()
    theirs = other_client.get("/api/comparison/repairs").json()

    assert mine == {"average_difference_cents": None, "share_basis_points": None, "cars": 1}
    assert theirs == {"average_difference_cents": 100_000, "share_basis_points": 10_000, "cars": 3}


@pytest.fixture
def queries() -> Iterator[list[str]]:
    """The SQL statements run while the test goes on."""
    statements: list[str] = []

    def record(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", record)
    yield statements
    event.remove(get_engine(), "before_cursor_execute", record)


def test_repairs_take_no_query_per_car(
    client: TestClient, owner: User, db: Session, queries: list[str]
) -> None:
    def count() -> int:
        queries.clear()
        assert client.get("/api/comparison/repairs").status_code == 200
        return len(queries)

    for _ in range(3):
        car = sold_with_repairs(client, db, owner, 100_000, 120_000)
        make_loan(db, owner, {car: 500_000})
    with_3 = count()
    for _ in range(3):
        car = sold_with_repairs(client, db, owner, 100_000, 120_000)
        make_loan(db, owner, {car: 500_000})

    assert count() == with_3
