"""Photos and PDFs of an expense, and photos of a car. The rules are in "Files" in docs/domain.md.

A file is received and converted without any transaction or lock, and only then saved. The steps on
disk are in app/files.py.
"""

import datetime as dt
import logging
import re
import unicodedata
from collections.abc import Iterable
from typing import Annotated
from urllib.parse import quote, unquote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict
from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session
from starlette.requests import ClientDisconnect

from app import backup_status, files, photos
from app.api.ownership import (
    get_owned_or_404,
    lock_child_or_404,
    lock_owned_or_404,
    lock_user,
)
from app.api.security import CurrentSession
from app.config import Settings
from app.db import get_db
from app.models import Car, Expense, MediaType, StoredFile

logger = logging.getLogger(__name__)

router = APIRouter()

# The name of the file, percent-encoded as UTF-8. Not in the address, because that is logged.
NAME_HEADER = "X-File-Name"
MAX_NAME_LENGTH = 200
PHOTO_ENDING = re.compile(r"\.(jpe?g|png|webp|hei[cf])$", re.IGNORECASE)

# Written to disk, with the free space checked again, each time this much was received.
WRITE_BYTES = 1024 * 1024
RETRY_AFTER_SECONDS = 20

# Nothing in a file can run or load anything, even when a browser opens it on its own.
FILE_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    # Kept, but only used after asking again, so not after logging out.
    "Cache-Control": "private, no-cache",
}

Db = Annotated[Session, Depends(get_db)]


class FileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    # image/jpeg or application/pdf.
    media_type: MediaType
    size_bytes: int
    # In pixels, only for a photo.
    width: int | None
    height: int | None
    # As it was when it was sent.
    original_name: str
    created_at: dt.datetime


class PhotoList(BaseModel):
    # Oldest first.
    photos: list[FileResponse]
    # Whether the app takes files at all. A limit that is reached is only said when adding.
    can_add: bool


def adding_is_open(request: Request) -> bool:
    """Read again each time. In production no setting opens it, only a proven backup."""
    settings: Settings = request.app.state.settings
    return settings.app_env == "development" or backup_status.files_are_proven()


def clean_name(header: str | None) -> str | None:
    """A name that is safe to show and to download with. None when there is nothing usable."""
    try:
        name = unquote(header or "", errors="strict")
    except UnicodeDecodeError:
        return None
    # Some browsers send the folder too.
    name = re.split(r"[/\\]", unicodedata.normalize("NFC", name))[-1]
    # Without control characters and the invisible ones that change the direction of the text.
    name = "".join(" " if c.isspace() else c for c in name if c.isspace() or c.isprintable())
    return " ".join(name.split()).lstrip(".")[:MAX_NAME_LENGTH].strip() or None


def content_disposition(file: StoredFile) -> str:
    """A photo is always a JPEG now, and a PDF never opens as anything else."""
    if file.media_type == MediaType.PHOTO:
        kind, name = "inline", PHOTO_ENDING.sub("", file.original_name) + ".jpg"
    else:
        kind, name = "attachment", file.original_name
        if not name.lower().endswith(".pdf"):
            name += ".pdf"
    return f"{kind}; filename*=UTF-8''{quote(name, safe='')}"


# Names of the files of a car or an expense, for whoever deletes it


def of_expense(expense_id: int) -> ColumnElement[bool]:
    return StoredFile.expense_id == expense_id


def of_car(car_id: int) -> ColumnElement[bool]:
    """The photos of the car and the files of its expenses."""
    return or_(
        StoredFile.car_id == car_id,
        StoredFile.expense_id.in_(select(Expense.id).where(Expense.car_id == car_id)),
    )


def count_files(db: Session, which: ColumnElement[bool]) -> int:
    return db.execute(select(func.count()).select_from(StoredFile).where(which)).scalar_one()


def stored_names(db: Session, which: ColumnElement[bool]) -> list[str]:
    """What to give to files.remove_stored() once the rows are gone. Read while the car is held."""
    return list(db.scalars(select(StoredFile.stored_name).where(which)))


# Adding a file


def refuse(message: str, code: int = status.HTTP_409_CONFLICT) -> HTTPException:
    return HTTPException(code, message)


def too_large() -> HTTPException:
    limit = files.MAX_UPLOAD_BYTES // 1024**2
    return refuse(f"This file is larger than {limit} MB.", status.HTTP_413_CONTENT_TOO_LARGE)


def busy() -> HTTPException:
    return HTTPException(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "The server is busy with other photos. Try again in a moment.",
        headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
    )


def not_kept() -> HTTPException:
    return HTTPException(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "The file was not saved. Try again.",
        headers={"Retry-After": "1"},
    )


class Target:
    """The expense or car that a file is added to."""

    def __init__(self, model: type[Expense] | type[Car], row_id: int) -> None:
        self.model = model
        self.row_id = row_id

    @property
    def parent(self) -> dict[str, int]:
        return {"expense_id" if self.model is Expense else "car_id": self.row_id}

    @property
    def files(self) -> ColumnElement[bool]:
        if self.model is Expense:
            return StoredFile.expense_id == self.row_id
        return StoredFile.car_id == self.row_id

    def check_owner(self, db: Session, user_id: int) -> None:
        get_owned_or_404(db, self.model, self.row_id, user_id)

    def lock(self, db: Session, user_id: int) -> None:
        """Hold the car, as for any change of an expense."""
        if self.model is Expense:
            lock_child_or_404(db, Expense, self.row_id, Car, Expense.car_id, user_id)
        else:
            lock_owned_or_404(db, Car, self.row_id, user_id)

    def saved(self, db: Session, user_id: int, key: UUID) -> StoredFile | None:
        """The file that was saved with this key before, such as when the answer never arrived."""
        found = db.scalar(
            select(StoredFile).where(StoredFile.user_id == user_id, StoredFile.key == key)
        )
        if found is not None and (found.expense_id, found.car_id) != (
            self.parent.get("expense_id"),
            self.parent.get("car_id"),
        ):
            raise refuse("This key was already used for a file somewhere else.")
        return found

    def check_limits(self, db: Session, user_id: int, new_bytes: int = 0) -> None:
        count = count_files(db, self.files)
        if self.model is Expense and count >= files.MAX_EXPENSE_FILES:
            raise refuse(f"An expense has at most {files.MAX_EXPENSE_FILES} files.")
        if self.model is Car and count >= files.MAX_CAR_PHOTOS:
            raise refuse(f"A car has at most {files.MAX_CAR_PHOTOS} photos.")
        size = StoredFile.size_bytes + func.coalesce(StoredFile.small_size_bytes, 0)
        used = db.scalar(select(func.sum(size)).where(StoredFile.user_id == user_id)) or 0
        if used + max(new_bytes, 1) > files.MAX_USER_BYTES:
            limit = files.MAX_USER_BYTES // 1024**3
            raise refuse(f"All your files together are at the limit of {limit} GB.")
        check_disk()


def check_disk() -> None:
    if files.free_bytes() < files.MIN_FREE_BYTES:
        raise refuse("The disk of the server is almost full, so it takes no more files.")


def check_before_body(
    db: Session, request: Request, target: Target, user_id: int, key: UUID
) -> FileResponse | None:
    """Everything that can be refused without the file. The answer when it was saved before."""
    try:
        target.check_owner(db, user_id)
        saved = target.saved(db, user_id, key)
        if saved is not None:
            return FileResponse.model_validate(saved)
        if not adding_is_open(request):
            raise refuse("Adding files is off until backups with files are proven to restore.")
        files.folder("incoming")
        target.check_limits(db, user_id)
    finally:
        # Ends the transaction that the login check began, and gives the connection back, so that
        # nothing is held while the file is received and converted.
        db.close()
    length = request.headers.get("content-length", "")
    if length.isdecimal() and int(length) > files.MAX_UPLOAD_BYTES:
        raise too_large()
    return None


async def receive(request: Request, upload: files.Upload) -> None:
    """Write the body to disk. It is counted, because Content-Length can say anything."""

    def write(data: bytes) -> None:
        check_disk()
        upload.append(data)

    received = 0
    waiting = bytearray()
    try:
        async for chunk in request.stream():
            received += len(chunk)
            if received > files.MAX_UPLOAD_BYTES:
                raise too_large()
            waiting += chunk
            if len(waiting) >= WRITE_BYTES:
                await run_in_threadpool(write, bytes(waiting))
                waiting.clear()
    except ClientDisconnect:
        raise refuse("The upload was cut off.", status.HTTP_400_BAD_REQUEST) from None
    if not received:
        raise refuse("This file is empty.", status.HTTP_422_UNPROCESSABLE_CONTENT)
    if waiting:
        await run_in_threadpool(write, bytes(waiting))


async def convert(upload: files.Upload) -> tuple[int, int]:
    try:
        async with photos.conversion_slot():
            size = await run_in_threadpool(
                photos.convert, upload.received, upload.photo, upload.small
            )
    except photos.Busy:
        raise busy() from None
    except photos.Refused as exc:
        if not upload.received.exists():
            raise files.LostFile from None
        raise refuse(str(exc), status.HTTP_422_UNPROCESSABLE_CONTENT) from None
    await run_in_threadpool(upload.drop_received)
    return size


def store_and_save(
    db: Session,
    target: Target,
    user_id: int,
    key: UUID,
    upload: files.Upload,
    media_type: MediaType,
    pixels: tuple[int, int] | None,
    name: str | None,
) -> tuple[FileResponse, bool]:
    """Move the files into place and save their row. Also says whether it is a new one."""
    try:
        saved_file, saved_small = upload.store(media_type)
        # First this lock, then the car, then the user. See app/files.py and ownership.py.
        files.hold_for_saving(db)
        target.lock(db, user_id)
        lock_user(db, user_id)
        before = target.saved(db, user_id, key)
        if before is None:
            small_size = saved_small.size_bytes if saved_small else 0
            target.check_limits(db, user_id, saved_file.size_bytes + small_size)
            files.check_stored(upload.stored_name, small=saved_small is not None)
            row = StoredFile(
                user_id=user_id,
                key=key,
                stored_name=upload.stored_name,
                media_type=media_type,
                size_bytes=saved_file.size_bytes,
                sha256=saved_file.sha256,
                small_size_bytes=saved_small.size_bytes if saved_small else None,
                small_sha256=saved_small.sha256 if saved_small else None,
                width=pixels[0] if pixels else None,
                height=pixels[1] if pixels else None,
                original_name=name or ("photo" if pixels else "document"),
                **target.parent,
            )
            db.add(row)
            db.flush()
        answer = FileResponse.model_validate(before or row)
        if before is not None:
            db.rollback()
    except Exception:
        # Certainly not saved.
        db.rollback()
        files.remove_stored(db, [upload.stored_name])
        raise
    if before is not None:
        files.remove_stored(db, [upload.stored_name])
        return answer, False
    # When this fails, the row can still have been saved. So the files stay, for the cleanup or for
    # the row.
    db.commit()
    return answer, True


async def add_file(
    request: Request, response: Response, db: Session, target: Target, user_id: int, key: UUID
) -> FileResponse:
    saved = await run_in_threadpool(check_before_body, db, request, target, user_id, key)
    if saved is not None:
        return saved
    try:
        with files.Upload() as upload:
            await receive(request, upload)
            media_type = await run_in_threadpool(upload.media_type)
            if media_type is None or (media_type == MediaType.PDF and target.model is Car):
                kinds = "a JPEG, PNG, WebP or HEIC photo"
                if target.model is Expense:
                    kinds = "a PDF, or " + kinds
                raise refuse(f"This is not {kinds}.", status.HTTP_422_UNPROCESSABLE_CONTENT)
            pixels = await convert(upload) if media_type == MediaType.PHOTO else None
            name = clean_name(request.headers.get(NAME_HEADER))
            answer, is_new = await run_in_threadpool(
                store_and_save, db, target, user_id, key, upload, media_type, pixels, name
            )
    except files.LostFile:
        logger.warning("An upload lost its file before it was saved")
        raise not_kept() from None
    if is_new:
        response.status_code = status.HTTP_201_CREATED
    return answer


@router.put(
    "/expenses/{expense_id}/files/{key}",
    responses={status.HTTP_201_CREATED: {"model": FileResponse}},
)
async def add_expense_file(
    expense_id: int,
    key: UUID,
    request: Request,
    response: Response,
    session: CurrentSession,
    db: Db,
) -> FileResponse:
    """Add one photo or PDF, sent as the body. Sending it again with the same key adds nothing."""
    target = Target(Expense, expense_id)
    return await add_file(request, response, db, target, session.user_id, key)


@router.put(
    "/cars/{car_id}/photos/{key}",
    responses={status.HTTP_201_CREATED: {"model": FileResponse}},
)
async def add_car_photo(
    car_id: int,
    key: UUID,
    request: Request,
    response: Response,
    session: CurrentSession,
    db: Db,
) -> FileResponse:
    """Add one photo to a car in any stage, sent as the body, like a file of an expense."""
    return await add_file(request, response, db, Target(Car, car_id), session.user_id, key)


# Reading and deleting, which always work


@router.get("/cars/{car_id}/photos")
def list_car_photos(car_id: int, request: Request, session: CurrentSession, db: Db) -> PhotoList:
    get_owned_or_404(db, Car, car_id, session.user_id)
    rows = db.scalars(select(StoredFile).where(StoredFile.car_id == car_id).order_by(StoredFile.id))
    return PhotoList(
        photos=[FileResponse.model_validate(row) for row in rows], can_add=adding_is_open(request)
    )


def same_etag(header: str | None, etag: str) -> bool:
    known = [value.strip().removeprefix("W/") for value in (header or "").split(",")]
    return etag in known or "*" in known


def content(db: Session, request: Request, file_id: int, user_id: int, *, small: bool) -> Response:
    file = get_owned_or_404(db, StoredFile, file_id, user_id)
    sha256 = file.small_sha256 if small else file.sha256
    if sha256 is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    headers = FILE_HEADERS | {
        "ETag": f'"{sha256}"',
        "Content-Disposition": content_disposition(file),
    }
    if same_etag(request.headers.get("if-none-match"), headers["ETag"]):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    try:
        data = files.stored_path(file.stored_name, small=small).read_bytes()
    except FileNotFoundError:
        logger.error("File %s is missing on disk", file.id)
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found") from None
    return Response(data, media_type=file.media_type, headers=headers)


def answers(*media_types: MediaType) -> dict[int | str, dict[str, object]]:
    return {200: {"content": {media_type: {} for media_type in media_types}}}


@router.get("/files/{file_id}", response_class=Response, responses=answers(*MediaType))
def get_file(file_id: int, request: Request, session: CurrentSession, db: Db) -> Response:
    """A photo to show, or a PDF to download."""
    return content(db, request, file_id, session.user_id, small=False)


@router.get("/files/{file_id}/small", response_class=Response, responses=answers(MediaType.PHOTO))
def get_small_file(file_id: int, request: Request, session: CurrentSession, db: Db) -> Response:
    """The small version of a photo. A PDF has none."""
    return content(db, request, file_id, session.user_id, small=True)


def remove_after_commit(db: Session, names: Iterable[str]) -> None:
    """Save the deletion, then remove the files. When the commit fails, nothing is removed."""
    db.commit()
    files.remove_stored(db, names)


@router.delete("/files/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(file_id: int, session: CurrentSession, db: Db) -> None:
    car_of_file = func.coalesce(
        StoredFile.car_id,
        select(Expense.car_id).where(Expense.id == StoredFile.expense_id).scalar_subquery(),
    )
    file = lock_child_or_404(db, StoredFile, file_id, Car, car_of_file, session.user_id)
    db.delete(file)
    remove_after_commit(db, [file.stored_name])
