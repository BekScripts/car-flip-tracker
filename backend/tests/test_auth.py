import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import auth
from app.api.security import SESSION_COOKIE
from app.models import LoginFailure, User, UserSession
from tests.conftest import EMAIL, PASSWORD

WRONG = "wrong password here"


def log_in(client: TestClient, email: str = EMAIL, password: str = PASSWORD) -> Response:
    return client.post("/api/auth/login", json={"email": email, "password": password})


def set_expiry(db: Session, remaining: timedelta) -> None:
    db.execute(update(UserSession).values(expires_at=datetime.now(UTC) + remaining))
    db.commit()


def age_failures(db: Session, by: timedelta) -> None:
    db.execute(update(LoginFailure).values(created_at=LoginFailure.created_at - by))
    db.commit()


# Login


def test_login_starts_a_session(client: TestClient, user: str) -> None:
    assert client.get("/api/auth/me").status_code == 401

    response = log_in(client)

    assert response.status_code == 200
    assert response.json() == {"email": EMAIL}
    assert client.get("/api/auth/me").json() == {"email": EMAIL}


def test_login_ignores_email_case_and_spaces(client: TestClient, user: str) -> None:
    assert log_in(client, email=" Owner@Example.COM ").status_code == 200


def test_only_hashes_are_stored(client: TestClient, user: str, db: Session) -> None:
    log_in(client)
    token = client.cookies[SESSION_COOKIE]

    assert db.scalar(select(UserSession.token_hash)) == auth.hash_token(token) != token
    password_hash = db.scalar(select(User.password_hash))
    assert password_hash is not None
    assert password_hash.startswith("$argon2id$")


def test_wrong_password_and_unknown_email_look_the_same(
    client: TestClient, user: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    checked: list[str | None] = []
    real_verify = auth.verify_password

    def spy(password: str, password_hash: str | None) -> bool:
        checked.append(password_hash)
        return real_verify(password, password_hash)

    monkeypatch.setattr(auth, "verify_password", spy)

    wrong = log_in(client, password=WRONG)
    unknown = log_in(client, email="nobody@example.com")

    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json() == {"detail": "Wrong email or password"}
    assert "set-cookie" not in wrong.headers
    assert "set-cookie" not in unknown.headers
    # Both ran a full password check, which is what dominates the response time.
    assert len(checked) == 2
    assert checked[1] is None


def test_unknown_email_is_checked_against_an_equally_slow_hash(user: str, db: Session) -> None:
    def parameters(password_hash: str) -> str:
        return password_hash.rsplit("$", 2)[0]

    password_hash = db.scalar(select(User.password_hash))
    assert password_hash is not None
    assert parameters(auth._DUMMY_HASH) == parameters(password_hash)


@pytest.mark.parametrize("email", ["", "no-at-sign", "a@b@c", "nul\x00@example.com", "é@x.com"])
def test_malformed_email_is_rejected(client: TestClient, email: str) -> None:
    assert log_in(client, email=email).status_code == 422


# Lockout


def test_lockout_after_five_failures(client: TestClient, user: str) -> None:
    for _ in range(5):
        assert log_in(client, password=WRONG).status_code == 401

    locked = log_in(client)  # Even the right password is refused now.

    assert locked.status_code == 429
    assert 14 * 60 < int(locked.headers["retry-after"]) <= 15 * 60
    assert "set-cookie" not in locked.headers


def test_unknown_email_is_locked_out_the_same_way(client: TestClient) -> None:
    statuses = [log_in(client, email="nobody@example.com").status_code for _ in range(6)]

    assert statuses == [401] * 5 + [429]


def test_lockout_is_per_email(client: TestClient, user: str) -> None:
    for _ in range(6):
        log_in(client, email="nobody@example.com")

    assert log_in(client).status_code == 200


def test_lockout_ends_when_the_window_passes(client: TestClient, user: str, db: Session) -> None:
    for _ in range(5):
        log_in(client, password=WRONG)
    # Attempts while locked out must not make the lockout longer.
    assert log_in(client).status_code == 429

    age_failures(db, timedelta(minutes=14))
    assert log_in(client).status_code == 429

    age_failures(db, timedelta(minutes=1))
    assert log_in(client).status_code == 200


def test_successful_login_clears_failures(client: TestClient, user: str, db: Session) -> None:
    for _ in range(4):
        log_in(client, password=WRONG)

    assert log_in(client).status_code == 200
    assert db.scalar(select(func.count()).select_from(LoginFailure)) == 0


def test_parallel_guesses_cannot_get_past_the_limit(client: TestClient, user: str) -> None:
    with ThreadPoolExecutor(10) as pool:
        statuses = list(pool.map(lambda _: log_in(client, password=WRONG).status_code, range(10)))

    assert sorted(statuses) == [401] * 5 + [429] * 5


# Sessions


def test_expired_session_is_rejected(client: TestClient, user: str, db: Session) -> None:
    log_in(client)
    set_expiry(db, timedelta(seconds=-1))

    assert client.get("/api/auth/me").status_code == 401


def test_session_is_extended_while_in_use(client: TestClient, user: str, db: Session) -> None:
    log_in(client)
    token = client.cookies[SESSION_COOKIE]
    set_expiry(db, timedelta(days=2))

    response = client.get("/api/auth/me")

    assert response.status_code == 200
    assert f"{SESSION_COOKIE}={token}" in response.headers["set-cookie"]
    assert "Max-Age=2592000" in response.headers["set-cookie"]
    expires_at = db.scalar(select(UserSession.expires_at))
    assert expires_at is not None
    assert expires_at > datetime.now(UTC) + timedelta(days=29, hours=23)


def test_recently_extended_session_is_left_alone(client: TestClient, user: str) -> None:
    log_in(client)

    assert "set-cookie" not in client.get("/api/auth/me").headers


def test_unknown_token_is_rejected(client: TestClient) -> None:
    client.cookies.set(SESSION_COOKIE, "made-up")

    assert client.get("/api/auth/me").status_code == 401


def test_logout_deletes_the_session_on_the_server(
    client: TestClient, user: str, db: Session
) -> None:
    log_in(client)
    token = client.cookies[SESSION_COOKIE]

    response = client.post("/api/auth/logout")

    assert response.status_code == 204
    assert SESSION_COOKIE not in client.cookies
    assert db.scalar(select(func.count()).select_from(UserSession)) == 0
    client.cookies.set(SESSION_COOKIE, token)
    assert client.get("/api/auth/me").status_code == 401


def test_logout_leaves_other_sessions(client: TestClient, user: str) -> None:
    log_in(client)
    other_token = client.cookies[SESSION_COOKIE]
    log_in(client)
    client.post("/api/auth/logout")

    client.cookies.set(SESSION_COOKIE, other_token)
    assert client.get("/api/auth/me").status_code == 200


# Password reset


def test_password_reset_ends_sessions_and_lockout(
    client: TestClient, user: str, db: Session
) -> None:
    log_in(client)
    for _ in range(5):
        log_in(client, password=WRONG)

    auth.reset_password(db, EMAIL, "a brand new password")

    assert client.get("/api/auth/me").status_code == 401
    assert log_in(client).status_code == 401
    assert log_in(client, password="a brand new password").status_code == 200


def test_password_reset_leaves_other_users_alone(
    client: TestClient, user: str, db: Session
) -> None:
    auth.create_user(db, "other@example.com", PASSWORD)
    log_in(client)

    auth.reset_password(db, "other@example.com", "a brand new password")

    assert client.get("/api/auth/me").status_code == 200


def test_login_fails_if_the_password_is_reset_while_it_runs(
    client: TestClient, user: str, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    real_verify: Callable[[str, str | None], bool] = auth.verify_password

    def verify_then_reset(password: str, password_hash: str | None) -> bool:
        result = real_verify(password, password_hash)
        auth.reset_password(db, EMAIL, "a brand new password")
        return result

    monkeypatch.setattr(auth, "verify_password", verify_then_reset)

    assert log_in(client).status_code == 401
    assert db.scalar(select(func.count()).select_from(UserSession)) == 0


# Cookie flags


def cookie_flags(response: Response) -> set[str]:
    return {part.strip().lower() for part in response.headers["set-cookie"].split(";")[1:]}


def test_cookie_flags_over_http(client: TestClient, user: str) -> None:
    flags = cookie_flags(log_in(client))

    assert flags == {"httponly", "samesite=lax", "path=/", "max-age=2592000"}


def test_cookie_flags_over_https(https_client: TestClient, user: str) -> None:
    flags = cookie_flags(log_in(https_client))

    assert flags == {"httponly", "samesite=lax", "path=/", "max-age=2592000", "secure"}
    assert "secure" in cookie_flags(https_client.post("/api/auth/logout"))


def test_forwarded_proto_does_not_affect_the_secure_flag(client: TestClient, user: str) -> None:
    client.headers["X-Forwarded-Proto"] = "https"

    assert "secure" not in cookie_flags(log_in(client))


# Database rules


def test_database_rejects_duplicate_and_uppercase_emails(user: str, db: Session) -> None:
    for email in (EMAIL, "Upper@example.com"):
        db.add(User(email=email, password_hash="x"))
        with pytest.raises(IntegrityError, match=re.compile("uq_users_email|email_lowercase")):
            db.commit()
        db.rollback()
