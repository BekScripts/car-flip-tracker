from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import AfterValidator, BaseModel, Field
from sqlalchemy.orm import Session

from app import auth
from app.api.security import CurrentSession, clear_session_cookie, set_session_cookie
from app.db import get_db

router = APIRouter(prefix="/auth")


class LoginRequest(BaseModel):
    email: Annotated[str, AfterValidator(auth.normalize_email)]
    password: str = Field(max_length=auth.MAX_PASSWORD_LENGTH)


class UserResponse(BaseModel):
    email: str


@router.post("/login")
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> UserResponse:
    try:
        user, token = auth.log_in(db, body.email, body.password)
    except auth.InvalidCredentials:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong email or password") from None
    except auth.TooManyLoginFailures as exc:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many failed logins",
            headers={"Retry-After": str(exc.retry_after)},
        ) from None
    set_session_cookie(request, response, token)
    return UserResponse(email=user.email)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(
    request: Request,
    response: Response,
    session: CurrentSession,
    db: Annotated[Session, Depends(get_db)],
) -> None:
    auth.end_session(db, session)
    clear_session_cookie(request, response)


@router.get("/me")
def me(session: CurrentSession) -> UserResponse:
    return UserResponse(email=session.user.email)
