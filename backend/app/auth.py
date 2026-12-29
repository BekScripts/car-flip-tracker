"""Users, passwords, sessions and the failed-login limit."""

import hashlib
import math
import re
import secrets
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.models import LoginFailure, User, UserSession

MIN_PASSWORD_LENGTH = 12
MAX_PASSWORD_LENGTH = 1024

SESSION_LIFETIME = timedelta(days=30)
# Extend a session at most this often, so that not every request writes to the database.
SESSION_EXTEND_AFTER = timedelta(days=1)

MAX_LOGIN_FAILURES = 5
LOGIN_FAILURE_WINDOW = timedelta(minutes=15)

# Printable ASCII around a single @. Whether the address really exists does not matter here.
EMAIL_PATTERN = re.compile(r"[!-?A-~]+@[!-?A-~]+")
MAX_EMAIL_LENGTH = 254

# The library's defaults are Argon2id with the RFC 9106 low-memory parameters.
_hasher = PasswordHasher()
# Checked when the email is unknown, so that takes as long as checking a wrong password.
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe())


class InvalidCredentials(Exception):
    pass


class TooManyLoginFailures(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__(f"retry after {retry_after} seconds")
        self.retry_after = retry_after


class UserExists(Exception):
    pass


class UserNotFound(Exception):
    pass


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > MAX_EMAIL_LENGTH or not EMAIL_PATTERN.fullmatch(email):
        raise ValueError("not a valid email address")
    return email


def check_new_password(password: str) -> None:
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"the password must be at least {MIN_PASSWORD_LENGTH} characters")
    if len(password) > MAX_PASSWORD_LENGTH:
        raise ValueError(f"the password must be at most {MAX_PASSWORD_LENGTH} characters")


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        _hasher.verify(password_hash or _DUMMY_HASH, password)
    except VerifyMismatchError:
        return False
    return password_hash is not None


def hash_token(token: str) -> str:
    # The token is 256 random bits, so unlike a password it does not need a slow hash.
    return hashlib.sha256(token.encode()).hexdigest()


def create_user(db: Session, email: str, password: str) -> None:
    email = normalize_email(email)
    check_new_password(password)
    db.add(User(email=email, password_hash=_hasher.hash(password)))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise UserExists(email) from None


def reset_password(db: Session, email: str, password: str) -> None:
    """Set a new password, end all of the user's sessions and lift any login lockout."""
    email = normalize_email(email)
    check_new_password(password)
    password_hash = _hasher.hash(password)
    user = db.scalar(select(User).where(User.email == email).with_for_update())
    if user is None:
        raise UserNotFound(email)
    user.password_hash = password_hash
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.execute(delete(LoginFailure).where(LoginFailure.email == email))
    db.commit()


def _start_attempt(db: Session, email: str) -> None:
    """Count this attempt as a failure up front; a successful login removes it again.

    Counting before the slow password check means parallel guesses cannot slip past the limit.
    """
    db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(email, 0))))
    now = datetime.now(UTC)
    window_start = now - LOGIN_FAILURE_WINDOW
    # Skip rows another login is already deleting, so that two cleanups cannot deadlock.
    outdated = (
        select(LoginFailure.id)
        .where(LoginFailure.created_at <= window_start)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(LoginFailure)
        .where(LoginFailure.id.in_(outdated))
        .execution_options(synchronize_session=False)
    )
    failures = db.scalars(
        select(LoginFailure.created_at)
        .where(LoginFailure.email == email, LoginFailure.created_at > window_start)
        .order_by(LoginFailure.created_at.desc())
        .limit(MAX_LOGIN_FAILURES)
    ).all()
    locked = len(failures) == MAX_LOGIN_FAILURES
    if not locked:
        db.add(LoginFailure(email=email, created_at=now))
    db.commit()
    if locked:
        wait = failures[-1] + LOGIN_FAILURE_WINDOW - now
        raise TooManyLoginFailures(max(1, math.ceil(wait.total_seconds())))


def log_in(db: Session, email: str, password: str) -> tuple[User, str]:
    """Check the credentials and start a session. Returns the user and the session token."""
    _start_attempt(db, email)
    found = db.execute(select(User.id, User.password_hash).where(User.email == email)).one_or_none()
    # Give the connection back while the slow password check runs.
    db.commit()
    if not verify_password(password, found.password_hash if found else None) or found is None:
        raise InvalidCredentials

    # Lock the user and check the hash again, in case the password was reset in the meantime.
    user = db.scalar(
        select(User)
        .where(User.id == found.id, User.password_hash == found.password_hash)
        .with_for_update()
    )
    if user is None:
        raise InvalidCredentials
    now = datetime.now(UTC)
    token = secrets.token_urlsafe(32)
    db.execute(delete(LoginFailure).where(LoginFailure.email == email))
    db.execute(
        delete(UserSession).where(UserSession.user_id == user.id, UserSession.expires_at <= now)
    )
    db.add(
        UserSession(
            user_id=user.id, token_hash=hash_token(token), expires_at=now + SESSION_LIFETIME
        )
    )
    db.commit()
    return user, token


def find_session(db: Session, token: str) -> tuple[UserSession | None, bool]:
    """Look up a live session. The second value says whether its expiry was just extended."""
    now = datetime.now(UTC)
    session = db.scalar(
        select(UserSession)
        .options(joinedload(UserSession.user))
        .where(UserSession.token_hash == hash_token(token), UserSession.expires_at > now)
    )
    if session is None:
        return None, False
    expires_at = now + SESSION_LIFETIME
    if expires_at - session.expires_at < SESSION_EXTEND_AFTER:
        return session, False
    db.execute(
        update(UserSession).where(UserSession.id == session.id).values(expires_at=expires_at)
    )
    db.commit()
    return session, True


def end_session(db: Session, session: UserSession) -> None:
    db.execute(delete(UserSession).where(UserSession.id == session.id))
    db.commit()
