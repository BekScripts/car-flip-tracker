"""Checks applied to every request: login required by default, and same-origin writes only."""

from collections.abc import Awaitable, Callable
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app import auth
from app.config import Settings
from app.db import get_db
from app.models import UserSession

SESSION_COOKIE = "carflip_session"

# The only routes that work without logging in.
PUBLIC_ROUTES = {("GET", "/api/health"), ("POST", "/api/auth/login")}

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


async def check_origin(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """Reject writes that do not come from our own pages (cross-site request forgery)."""
    settings: Settings = request.app.state.settings
    if request.method in UNSAFE_METHODS and request.headers.getlist("origin") != [
        settings.app_origin
    ]:
        return JSONResponse(
            {"detail": "Origin header is missing or does not match APP_ORIGIN"},
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return await call_next(request)


def set_session_cookie(request: Request, response: Response, token: str) -> None:
    settings: Settings = request.app.state.settings
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(auth.SESSION_LIFETIME.total_seconds()),
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.secure_cookies,
    )


def clear_session_cookie(request: Request, response: Response) -> None:
    settings: Settings = request.app.state.settings
    response.delete_cookie(
        SESSION_COOKIE, path="/", httponly=True, samesite="lax", secure=settings.secure_cookies
    )


def require_login(
    request: Request, response: Response, db: Annotated[Session, Depends(get_db)]
) -> None:
    """Applied to the whole app, so a new route is private unless listed in PUBLIC_ROUTES."""
    if (request.method, request.url.path) in PUBLIC_ROUTES:
        return
    token = request.cookies.get(SESSION_COOKIE)
    session, extended = auth.find_session(db, token) if token else (None, False)
    if token is None or session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    if extended:
        set_session_cookie(request, response, token)
    request.state.user_session = session


def get_current_session(
    request: Request, _: Annotated[None, Depends(require_login)]
) -> UserSession:
    return request.state.user_session


CurrentSession = Annotated[UserSession, Depends(get_current_session)]
