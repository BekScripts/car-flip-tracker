"""The files on disk: receiving, keeping and removing them. The rules are in "Files" in
docs/domain.md.

    incoming/   what is being received or converted. Never has a row, and is never backed up.
    stored/     what the rows of the table files name: <stored_name>, and <stored_name>.small.
                A file is only ever added or removed, never changed.
"""

import contextlib
import hashlib
import logging
import os
import re
import secrets
import shutil
import time
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.models import MediaType, StoredFile

logger = logging.getLogger(__name__)

FILES_DIR = Path("/var/lib/car-flip-tracker/files")

# The limits, all in one place but those of the pixels, which are in app/photo_worker.py.
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_EXPENSE_FILES = 10
MAX_CAR_PHOTOS = 60
MAX_USER_BYTES = 5 * 1024**3
# The database is on the same disk.
MIN_FREE_BYTES = 2 * 1024**3

# The number of the Postgres advisory lock that keeps files and rows together. An upload holds it
# shared from before it looks at its files until its row is saved, and a backup while it copies.
# Removing files needs it alone. Always the first lock of a transaction: this one, cars, user.
BACKUP_LOCK = 141_001

# A file without a row can belong to an upload that is still running, so it is left this long.
LEFTOVER_SECONDS = 60 * 60
# More files without a row than this look like a wrong database, not like leftovers.
MAX_LEFTOVERS = 25

SMALL = ".small"
STORED_FILE = re.compile(rf"([0-9a-f]{{32}})({re.escape(SMALL)})?")

PHOTO_STARTS = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")
HEIC_BRANDS = (b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1")
PDF_END_BYTES = 2048


class LostFile(Exception):
    """A file of an upload is gone before its row was saved."""


def folder(name: str) -> Path:
    path = FILES_DIR / name
    path.mkdir(mode=0o755, exist_ok=True)
    return path


def free_bytes() -> int:
    return shutil.disk_usage(FILES_DIR).free


def stored_path(stored_name: str, *, small: bool = False) -> Path:
    return FILES_DIR / "stored" / (stored_name + SMALL if small else stored_name)


@dataclass(frozen=True)
class Saved:
    """A file with its size and SHA-256."""

    size_bytes: int
    sha256: str


class Upload:
    """The files of one upload while it is received and converted. Whatever is left of them when it
    ends is removed."""

    def __init__(self) -> None:
        self.stored_name = secrets.token_hex(16)
        incoming = folder("incoming")
        self.received = incoming / f"{self.stored_name}.received"
        self.photo = incoming / f"{self.stored_name}.photo"
        self.small = incoming / f"{self.stored_name}.small"

    def append(self, data: bytes) -> None:
        with open(self.received, "ab", opener=lambda path, flags: os.open(path, flags, 0o644)) as f:
            f.write(data)

    def media_type(self) -> MediaType | None:
        """What it is by its content. None for anything else than a photo or a PDF."""
        with self._opened(self.received) as file:
            start = file.read(16)
            if start.startswith(b"%PDF-"):
                size = file.seek(0, os.SEEK_END)
                file.seek(max(0, size - PDF_END_BYTES))
                return MediaType.PDF if b"%%EOF" in file.read() else None
        if (
            start.startswith(PHOTO_STARTS)
            or (start[:4] == b"RIFF" and start[8:12] == b"WEBP")
            or (start[4:8] == b"ftyp" and start[8:12] in HEIC_BRANDS)
        ):
            return MediaType.PHOTO
        return None

    def store(self, media_type: MediaType) -> tuple[Saved, Saved | None]:
        """Flush the files to disk and move them into place. The caller removes them again when
        their row is not saved."""
        stored = folder("stored")
        if media_type == MediaType.PDF:
            moves = [(self.received, stored_path(self.stored_name))]
        else:
            moves = [
                (self.photo, stored_path(self.stored_name)),
                (self.small, stored_path(self.stored_name, small=True)),
            ]
        saved = [self._flush(source) for source, _ in moves]
        try:
            for source, target in moves:
                os.rename(source, target)
        except FileNotFoundError:
            raise LostFile from None
        # The names of the files are part of the folder.
        descriptor = os.open(stored, os.O_RDONLY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
        return saved[0], saved[1] if len(saved) == 2 else None

    def _flush(self, path: Path) -> Saved:
        with self._opened(path) as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
            # Readable by the user that runs the backup.
            os.fchmod(file.fileno(), 0o644)
            os.fsync(file.fileno())
            return Saved(os.fstat(file.fileno()).st_size, digest)

    @contextlib.contextmanager
    def _opened(self, path: Path) -> Iterator[BinaryIO]:
        try:
            with open(path, "rb") as file:
                yield file
        except FileNotFoundError:
            raise LostFile from None

    def drop_received(self) -> None:
        """A photo as it was sent, with its location, is not kept."""
        self.received.unlink(missing_ok=True)

    def __enter__(self) -> Upload:
        return self

    def __exit__(self, *_: object) -> None:
        for path in (self.received, self.photo, self.small):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.exception("A file of an upload stays for the cleanup")


def hold_for_saving(db: Session) -> None:
    """Nothing is removed until this transaction ends. A backup may go on."""
    db.execute(select(func.pg_advisory_xact_lock_shared(BACKUP_LOCK)))


def check_stored(stored_name: str, *, small: bool) -> None:
    """After hold_for_saving(): the files are there, and from now on until the row is saved."""
    try:
        os.utime(stored_path(stored_name))
        if small:
            os.utime(stored_path(stored_name, small=True))
    except FileNotFoundError:
        raise LostFile from None


def _may_remove(db: Session) -> bool:
    """Whether no upload is saving and no backup is copying, until this transaction ends."""
    return db.execute(select(func.pg_try_advisory_xact_lock(BACKUP_LOCK))).scalar_one()


def _without_row(db: Session, names: Iterable[str]) -> set[str]:
    names = set(names)
    query = select(StoredFile.stored_name).where(StoredFile.stored_name.in_(names))
    return names - set(db.scalars(query))


def _unlink(db: Session, paths: Iterable[Path]) -> int:
    """The only place that removes anything from stored/. Only files that no row names."""
    by_name: dict[str, list[Path]] = {}
    for path in paths:
        by_name.setdefault(path.name.removesuffix(SMALL), []).append(path)
    removed = 0
    for name in _without_row(db, by_name):
        for path in by_name[name]:
            with contextlib.suppress(FileNotFoundError):
                path.unlink()
                removed += 1
    return removed


def remove_stored(db: Session, stored_names: Iterable[str]) -> None:
    """Remove files whose rows are gone. Called after the transaction that deleted the rows.

    Never fails: what cannot be removed now stays for clean_files().
    """
    names = list(stored_names)
    if not names:
        return
    try:
        if _may_remove(db):
            _unlink(
                db, [stored_path(name, small=small) for name in names for small in (False, True)]
            )
        else:
            logger.info("A backup or an upload is busy, so %s files wait", len(names))
        db.commit()
    except OSError, SQLAlchemyError:
        logger.exception("Removing files failed, so they wait for the cleanup")
        with contextlib.suppress(SQLAlchemyError):
            db.rollback()


def _older_files(name: str) -> list[Path]:
    """The files in a folder that no running upload can still need."""
    limit = time.time() - LEFTOVER_SECONDS
    found = []
    with contextlib.suppress(FileNotFoundError), os.scandir(FILES_DIR / name) as entries:
        for entry in entries:
            with contextlib.suppress(FileNotFoundError):
                if entry.stat(follow_symlinks=False).st_mtime < limit:
                    found.append(Path(entry.path))
    return found


class NotCleaned(Exception):
    """Files without a row were left. The message says why."""


def clean_files(db: Session, remove: int | None = None) -> str:
    """Remove what uploads and deletions left behind, and say what was done.

    remove is the exact number of files without a row that may go, for more than MAX_LEFTOVERS. Only
    a person passes it, after reading the number here.
    """
    incoming = 0
    for path in _older_files("incoming"):
        with contextlib.suppress(FileNotFoundError):
            path.unlink()
            incoming += 1
    done = f"Removed {incoming} from unfinished uploads."

    if not _may_remove(db):
        db.rollback()
        raise NotCleaned(f"{done} A backup or an upload is busy, so nothing else was removed.")
    # Everything is counted while nothing can be added or removed.
    rows = set(db.scalars(select(StoredFile.stored_name)))
    there = sum(stored_path(name).is_file() for name in rows)
    leftovers = [
        path
        for path in _older_files("stored")
        if (match := STORED_FILE.fullmatch(path.name)) and match[1] not in rows
    ]
    seen = f"{len(rows)} rows, {there} of them with their file. {len(leftovers)} files have no row."
    problem = None
    if leftovers and not rows:
        problem = "The table is empty, so this can be the wrong database."
    elif remove is not None and remove != len(leftovers):
        problem = f"That is not {remove}."
    elif remove is None and len(leftovers) > MAX_LEFTOVERS:
        problem = (
            "That is a lot, so this can be the wrong database. If it is the right one, run"
            f" clean-files --remove {len(leftovers)}"
        )
    if problem:
        db.rollback()
        raise NotCleaned(f"{done} {seen} None of them was removed. {problem}")
    removed = _unlink(db, leftovers)
    db.commit()
    return f"{done} {seen} Removed {removed}."
