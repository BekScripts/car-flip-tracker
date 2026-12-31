"""When the last good backup and restore test ran, as written by the backup scripts.

Each file holds a UTC time and a snapshot ID, like "2026-12-30T03:30:12Z 1a2b3c4d".
See "Backups" in docs/server-setup.md.
"""

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

STATUS_DIR = Path("/var/lib/car-flip-tracker/backup-status")


_TIME = r"(?P<time>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z)"
# The time and the snapshot, exactly as scripts/deploy.sh reads them.
_BACKUP_LINE = re.compile(rf"{_TIME} [0-9a-f]{{8,64}}")
# What each file must hold before the app takes files. The proof has the commit it was made with,
# and how many files were restored.
_FILES_GATE = {
    "last-backup": _BACKUP_LINE,
    "last-restore-test": _BACKUP_LINE,
    "files-restore-proof": re.compile(rf"{_TIME} [0-9a-f]{{40}} [1-9][0-9]*"),
}


@dataclass(frozen=True)
class BackupStatus:
    last_backup_at: datetime | None
    last_restore_test_at: datetime | None


def _read_time(path: Path) -> datetime | None:
    try:
        return datetime.fromisoformat(path.read_text().split()[0])
    except OSError, IndexError, ValueError:
        return None


def read_backup_status(folder: Path = STATUS_DIR) -> BackupStatus:
    """Missing or unreadable files count as never."""
    return BackupStatus(
        last_backup_at=_read_time(folder / "last-backup"),
        last_restore_test_at=_read_time(folder / "last-restore-test"),
    )


def _proves(path: Path, pattern: re.Pattern[str]) -> bool:
    try:
        match = pattern.fullmatch(path.read_text().rstrip("\n"))
        return match is not None and datetime.fromisoformat(match["time"]) <= datetime.now(UTC)
    except OSError, ValueError:
        return False


def files_are_proven(folder: Path | None = None) -> bool:
    """Whether backups with files were proven to restore. Not when one is missing or damaged."""
    folder = folder or STATUS_DIR
    return all(_proves(folder / name, pattern) for name, pattern in _FILES_GATE.items())
