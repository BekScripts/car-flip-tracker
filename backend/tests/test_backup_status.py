from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app.backup_status import BackupStatus, files_are_proven, read_backup_status
from tests.pictures import open_gate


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


# What must be proven before the app takes files


def ago(seconds: int) -> str:
    return (datetime.now(UTC) - timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")


COMMIT = "0123456789abcdef0123456789abcdef01234567"
# The same lines as scripts/test-stack.sh gives to deploy.sh, and some more.
BAD_LINES = [
    "",
    "broken",
    ago(60),
    f"{ago(60)} ",
    "2026-13-01T00:00:00Z 1a2b3c4d",
    "2026-02-30T00:00:00Z 1a2b3c4d",
    f"{ago(-3600)} 1a2b3c4d",
    f"{ago(60)} 1a2b3c4",
    f"{ago(60)} {'a' * 65}",
    f"{ago(60)} 1A2B3C4D",
    f"{ago(60)} 1a2b3c4d 3",
    f"{ago(60)}  1a2b3c4d",
    f" {ago(60)} 1a2b3c4d",
    f"{ago(60)} 1a2b3c4d\n{ago(60)} 1a2b3c4d",
    f"{ago(60)[:-1]}+00:00 1a2b3c4d",
    f"{ago(60)[:-1]} 1a2b3c4d",
]
BAD_PROOFS = [
    *BAD_LINES,
    f"{ago(60)} 1a2b3c4d",
    f"{ago(60)} {COMMIT}",
    f"{ago(60)} {COMMIT} 0",
    f"{ago(60)} {COMMIT} 03",
    f"{ago(60)} {COMMIT} -1",
    f"{ago(60)} {COMMIT} 3 4",
    f"{ago(60)} {COMMIT[:-1]} 3",
    f"{ago(-3600)} {COMMIT} 3",
]


def test_the_proof_of_files(tmp_path: Path) -> None:
    assert not files_are_proven(tmp_path / "missing")
    assert not files_are_proven(tmp_path)
    open_gate(tmp_path)
    assert files_are_proven(tmp_path)

    # An old one counts, because the alert about the backup says that it is old.
    for snapshot in ["1a2b3c4d", "a" * 64]:
        for name in ["last-backup", "last-restore-test"]:
            (tmp_path / name).write_text(f"{ago(90 * 86400)} {snapshot}\n")
    for count in ["1", "20"]:
        (tmp_path / "files-restore-proof").write_text(f"{ago(90 * 86400)} {COMMIT} {count}\n")
        assert files_are_proven(tmp_path)


@pytest.mark.parametrize(
    ("name", "line"),
    [
        *(("last-backup", line) for line in BAD_LINES),
        *(("last-restore-test", line) for line in BAD_LINES),
        *(("files-restore-proof", line) for line in BAD_PROOFS),
    ],
)
def test_a_line_that_proves_nothing(tmp_path: Path, name: str, line: str) -> None:
    open_gate(tmp_path)
    (tmp_path / name).write_text(f"{line}\n")
    assert not files_are_proven(tmp_path)

    (tmp_path / name).write_bytes(b"\xff\xfe")
    assert not files_are_proven(tmp_path)
