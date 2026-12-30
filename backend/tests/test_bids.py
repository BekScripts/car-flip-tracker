import dataclasses
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.bids import Estimates, at_bid, auction_fees, max_bid
from app.models import BidEstimate, Stage, User
from tests.conftest import PASSWORD
from tests.factories import make_car, make_user

# The worked examples below all use these costs:
#   Expected sale price $12,000.00. Repairs $1,500.00, shipping $500.00, selling costs $200.00 and
#   other costs $100.00: $2,300.00. Auction fees 10% of the bid + $100.00.
#   Total cost at bid B: B + 0.1 B + 100.00 + 2,300.00 = 1.1 B + $2,400.00
#   Profit at bid B:     12,000.00 - (1.1 B + 2,400.00) = $9,600.00 - 1.1 B
COSTS: dict[str, Any] = {
    "expected_sale_price_cents": 1_200_000,
    "repairs_cents": 150_000,
    "shipping_cents": 50_000,
    "selling_costs_cents": 20_000,
    "other_costs_cents": 10_000,
    "auction_fee_basis_points": 1_000,
    "auction_fee_fixed_cents": 10_000,
}


def estimates(**fields: Any) -> Estimates:
    values = COSTS | {"target_profit_cents": None, "target_profit_basis_points": None}
    return Estimates(**(values | fields))


# The math


def test_max_bid_for_a_target_amount() -> None:
    # Target $2,000.00: 9,600.00 - 1.1 B >= 2,000.00, so B <= 6,909.09, and $6,909 is the bid.
    #   At $6,909: fees 690.90 + 100.00 = 790.90, total cost 9,999.90, profit 2,000.10. Enough.
    #   At $6,910: fees 691.00 + 100.00 = 791.00, total cost 10,001.00, profit 1,999.00. Short.
    target = estimates(target_profit_cents=200_000)

    assert max_bid(target) == 690_900
    assert at_bid(target, 690_900).profit_cents == 200_010
    assert at_bid(target, 690_900).meets_target
    assert at_bid(target, 691_000).profit_cents == 199_900
    assert not at_bid(target, 691_000).meets_target


def test_max_bid_for_a_target_percentage() -> None:
    # Target 25% of the total cost: 12,000.00 - cost >= 0.25 cost, so the cost can be up to
    # 12,000.00 / 1.25 = 9,600.00. Then 1.1 B + 2,400.00 <= 9,600.00, so B <= 6,545.45: $6,545.
    #   At $6,545: total cost 9,599.50, profit 2,400.50, and 25% of the cost is 2,399.875. Enough.
    #   At $6,546: total cost 9,600.60, profit 2,399.40, and 25% of the cost is 2,400.15. Short.
    #   Return at $6,545: 2,400.50 / 9,599.50 = 25.0065%, which is 2,501 basis points rounded.
    target = estimates(target_profit_basis_points=2_500)

    assert max_bid(target) == 654_500
    assert at_bid(target, 654_500).meets_target
    assert at_bid(target, 654_500).return_basis_points == 2_501
    assert not at_bid(target, 654_600).meets_target


def test_a_target_met_exactly_is_enough() -> None:
    # At $6,909 the profit is $2,000.10, so a target of exactly that still allows $6,909.
    assert max_bid(estimates(target_profit_cents=200_010)) == 690_900
    assert max_bid(estimates(target_profit_cents=200_011)) == 690_800


@pytest.mark.parametrize(
    ("target", "missed"),
    [
        # At a bid of 0, the cost is $2,400.00. Selling for $3,000.00 makes $600.00, which is 25%.
        ({"target_profit_cents": 60_000}, {"target_profit_cents": 60_001}),
        ({"target_profit_basis_points": 2_500}, {"target_profit_basis_points": 2_501}),
    ],
)
def test_no_room_for_profit(target: dict[str, int], missed: dict[str, int]) -> None:
    low_price = estimates(expected_sale_price_cents=300_000)

    assert max_bid(dataclasses.replace(low_price, **target)) == 0
    assert max_bid(dataclasses.replace(low_price, **missed)) is None


def test_fees_round_half_up_to_the_cent() -> None:
    # 12.5% of $1,001.00 is $125.125, so $125.13 with the fixed $100.00: $225.13.
    assert auction_fees(estimates(auction_fee_basis_points=1_250), 100_100) == 22_513


def test_the_max_bid_counts_the_fees_on_itself() -> None:
    # Without the 10%, only the fixed fee is left: 12,000.00 - B - 100.00 - 2,300.00 >= 2,000.00,
    # so B <= $7,600. With it, the bid is $6,909, as in the first example.
    no_share = estimates(auction_fee_basis_points=0, target_profit_cents=200_000)

    assert max_bid(no_share) == 760_000
    assert max_bid(estimates(target_profit_cents=200_000)) == 690_900


def test_nothing_to_pay_has_no_return() -> None:
    free = Estimates(0, 0, 0, 0, 0, 0, 0, None, 1_000)

    assert at_bid(free, 0).return_basis_points is None
    assert max_bid(free) == 0


# The tables


@pytest.fixture
def owner(db: Session, client: TestClient) -> User:
    """A user logged in on the client."""
    user = make_user(db)
    response = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
    assert response.status_code == 200
    return user


def test_an_estimate_has_one_target(db: Session, owner: User) -> None:
    car = make_car(db, owner)
    values = COSTS | {"car_id": car.id}

    db.add(BidEstimate(**values, target_profit_cents=1, target_profit_basis_points=1))
    with pytest.raises(IntegrityError, match="one_target"):
        db.commit()
    db.rollback()
    db.add(BidEstimate(**values))
    with pytest.raises(IntegrityError, match="one_target"):
        db.commit()


def test_deleting_a_car_deletes_its_estimates(client: TestClient, db: Session, owner: User) -> None:
    car = make_car(db, owner)
    put_estimates(client, car.id, target_profit_cents=200_000)

    assert client.delete(f"/api/cars/{car.id}").status_code == 204

    assert db.scalar(select(func.count()).select_from(BidEstimate)) == 0


# The API


def put_estimates(client: TestClient, car_id: int, **fields: Any) -> dict[str, Any]:
    response = client.put(f"/api/cars/{car_id}/bid-estimates", json=COSTS | fields)
    assert response.status_code == 200, response.json()
    return response.json()


def test_defaults_start_at_zero(client: TestClient, owner: User) -> None:
    assert client.get("/api/bid-defaults").json() == {
        "auction_fee_basis_points": 0,
        "auction_fee_fixed_cents": 0,
        "target_profit_cents": 0,
        "target_profit_basis_points": None,
    }


def test_new_cars_start_from_the_defaults(client: TestClient, owner: User, db: Session) -> None:
    defaults = {
        "auction_fee_basis_points": 1_250,
        "auction_fee_fixed_cents": 8_900,
        "target_profit_cents": None,
        "target_profit_basis_points": 2_000,
    }
    assert client.put("/api/bid-defaults", json=defaults).json() == defaults
    car = make_car(db, owner)

    body = client.get(f"/api/cars/{car.id}/bid-estimates").json()

    assert body == defaults | {
        "expected_sale_price_cents": None,
        "repairs_cents": 0,
        "shipping_cents": 0,
        "selling_costs_cents": 0,
        "other_costs_cents": 0,
        "saved": False,
        "max_bid": None,
    }


def test_saved_estimates_keep_their_own_fees(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)
    saved = put_estimates(client, car.id, target_profit_cents=200_000)
    client.put(
        "/api/bid-defaults",
        json={
            "auction_fee_basis_points": 1_500,
            "auction_fee_fixed_cents": 0,
            "target_profit_basis_points": 3_000,
        },
    )

    body = client.get(f"/api/cars/{car.id}/bid-estimates").json()

    assert body == saved
    assert body["saved"] is True
    assert body["max_bid"] == {
        "max_bid_cents": 690_900,
        "room_for_profit": True,
        "at_max_bid": {
            "bid_cents": 690_900,
            "auction_fees_cents": 79_090,
            "total_cost_cents": 999_990,
            "profit_cents": 200_010,
            "return_basis_points": 2_000,
            "meets_target": True,
        },
    }


def test_says_when_there_is_no_room_for_profit(
    client: TestClient, owner: User, db: Session
) -> None:
    car = make_car(db, owner)

    body = put_estimates(
        client, car.id, expected_sale_price_cents=300_000, target_profit_cents=60_001
    )

    assert body["max_bid"] == {"max_bid_cents": None, "room_for_profit": False, "at_max_bid": None}


def test_profit_at_any_bid(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)
    put_estimates(client, car.id, target_profit_basis_points=2_500)

    response = client.get(f"/api/cars/{car.id}/bid-estimates/at", params={"bid_cents": 654_600})

    assert response.json() == {
        "bid_cents": 654_600,
        "auction_fees_cents": 75_460,
        "total_cost_cents": 960_060,
        "profit_cents": 239_940,
        "return_basis_points": 2_499,
        "meets_target": False,
    }


def test_profit_needs_the_expected_sale_price(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)

    response = client.get(f"/api/cars/{car.id}/bid-estimates/at", params={"bid_cents": 100})

    assert response.status_code == 409
    assert (
        client.get(f"/api/cars/{car.id}/bid-estimates/at", params={"bid_cents": -1}).status_code
        == 422
    )


@pytest.mark.parametrize(
    "target",
    [{}, {"target_profit_cents": 100, "target_profit_basis_points": 100}],
)
def test_refuses_anything_but_one_target(
    client: TestClient, owner: User, db: Session, target: dict[str, int]
) -> None:
    car = make_car(db, owner)

    response = client.put(f"/api/cars/{car.id}/bid-estimates", json=COSTS | target)
    defaults = client.put(
        "/api/bid-defaults",
        json={"auction_fee_basis_points": 0, "auction_fee_fixed_cents": 0} | target,
    )

    assert (response.status_code, defaults.status_code) == (422, 422)


def test_refuses_negative_amounts(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner)

    response = client.put(
        f"/api/cars/{car.id}/bid-estimates",
        json=COSTS | {"repairs_cents": -1, "target_profit_cents": 0},
    )

    assert response.status_code == 422


def test_estimates_are_kept_after_buying(client: TestClient, owner: User, db: Session) -> None:
    car = make_car(db, owner, Stage.BIDDING)
    saved = put_estimates(client, car.id, target_profit_cents=200_000)

    moved = client.post(
        f"/api/cars/{car.id}/stage", json={"stage": "bought", "purchase_price_cents": 650_000}
    )

    assert moved.status_code == 200
    assert client.get(f"/api/cars/{car.id}/bid-estimates").json() == saved


def test_only_the_users_own_cars(client: TestClient, owner: User, db: Session) -> None:
    other_car = make_car(db, make_user(db))
    put = client.put(
        f"/api/cars/{other_car.id}/bid-estimates", json=COSTS | {"target_profit_cents": 0}
    )

    assert put.status_code == 404
    assert client.get(f"/api/cars/{other_car.id}/bid-estimates").status_code == 404
    at = client.get(f"/api/cars/{other_car.id}/bid-estimates/at", params={"bid_cents": 0})
    assert at.status_code == 404


# Calculating without saving


def test_calculates_without_a_car(client: TestClient, owner: User) -> None:
    response = client.post(
        "/api/bid-calculation",
        json=COSTS | {"target_profit_basis_points": 2_500, "bid_cents": 654_600},
    )

    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["max_bid"]["max_bid_cents"] == 654_500
    assert body["at_bid"] == {
        "bid_cents": 654_600,
        "auction_fees_cents": 75_460,
        "total_cost_cents": 960_060,
        "profit_cents": 239_940,
        "return_basis_points": 2_499,
        "meets_target": False,
    }


def test_calculating_saves_nothing(client: TestClient, owner: User, db: Session) -> None:
    client.post("/api/bid-calculation", json=COSTS | {"target_profit_cents": 200_000})

    assert db.scalar(select(func.count()).select_from(BidEstimate)) == 0


def test_calculation_without_a_bid_or_a_sale_price(client: TestClient, owner: User) -> None:
    no_bid = client.post("/api/bid-calculation", json=COSTS | {"target_profit_cents": 0}).json()
    no_price = client.post(
        "/api/bid-calculation",
        json=COSTS | {"expected_sale_price_cents": None, "target_profit_cents": 0, "bid_cents": 1},
    ).json()

    assert (no_bid["max_bid"]["room_for_profit"], no_bid["at_bid"]) == (True, None)
    assert no_price == {"max_bid": None, "at_bid": None}


def test_calculation_says_when_there_is_no_room(client: TestClient, owner: User) -> None:
    body = client.post(
        "/api/bid-calculation",
        json=COSTS | {"expected_sale_price_cents": 300_000, "target_profit_cents": 60_001},
    ).json()

    assert body["max_bid"] == {"max_bid_cents": None, "room_for_profit": False, "at_max_bid": None}


def test_calculation_checks_its_input(client: TestClient, owner: User) -> None:
    both = client.post(
        "/api/bid-calculation",
        json=COSTS | {"target_profit_cents": 0, "target_profit_basis_points": 0},
    )
    negative = client.post(
        "/api/bid-calculation", json=COSTS | {"target_profit_cents": 0, "bid_cents": -1}
    )

    assert (both.status_code, negative.status_code) == (422, 422)


def test_calculation_needs_a_login(client: TestClient) -> None:
    response = client.post("/api/bid-calculation", json=COSTS | {"target_profit_cents": 0})

    assert response.status_code == 401
