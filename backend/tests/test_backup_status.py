from datetime import UTC, datetime
from pathlib import Path

from app.backup_status import BackupStatus, read_backup_status


def test_reads_the_times_written_by_the_scripts(tmp_path: Path) -> None:
    (tmp_path / "last-backup").write_text("2026-12-30T03:30:12Z 1a2b3c4d\n")
    (tmp_path / "last-restore-test").write_text("2026-12-27T05:00:40Z 0f9e8d7c\n")

    assert read_backup_status(tmp_path) == BackupStatus(
        last_backup_at=datetime(2026, 12, 30, 3, 30, 12, tzinfo=UTC),
        last_restore_test_at=datetime(2026, 12, 27, 5, 0, 40, tzinfo=UTC),
    )


def test_missing_or_broken_files_count_as_never(tmp_path: Path) -> None:
    (tmp_path / "last-backup").write_text("")
    (tmp_path / "last-restore-test").write_text("yesterday\n")

    assert read_backup_status(tmp_path) == BackupStatus(None, None)
    assert read_backup_status(tmp_path / "missing") == BackupStatus(None, None)
