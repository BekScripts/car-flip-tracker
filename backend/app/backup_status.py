"""When the last good backup and restore test ran, as written by the backup scripts.

Each file holds a UTC time and a snapshot ID, like "2026-12-30T03:30:12Z 1a2b3c4d".
See "Backups" in docs/server-setup.md.
"""

from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

STATUS_DIR = Path("/var/lib/car-flip-tracker/backup-status")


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
