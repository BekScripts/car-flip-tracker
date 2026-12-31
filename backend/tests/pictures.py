"""Made-up photos and PDFs, and the requests that send them. Never a real photo or receipt."""

import io
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from httpx2 import Response
from PIL import Image
from pillow_heif import register_heif_opener

from app.models import MediaType, StoredFile, User

register_heif_opener()

PDF = b"%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"
# Found in a file or a log, it did not come from the test itself.
SECRET = "Wintergreen-Quennell"

RED, BLUE = (220, 30, 30), (30, 30, 220)


def two_colors(size: tuple[int, int] = (64, 32), mode: str = "RGB") -> Image.Image:
    """Blue on the left half and red on the right one."""
    image = Image.new("RGB", size, RED)
    image.paste(BLUE, (0, 0, size[0] // 2, size[1]))
    return image.convert(mode)


def saved(image: Image.Image, kind: str = "JPEG", **options: Any) -> bytes:
    file = io.BytesIO()
    image.save(file, kind, **options)
    return file.getvalue()


def opened(content: bytes) -> Image.Image:
    image = Image.open(io.BytesIO(content))
    image.load()
    return image


PHOTO = saved(two_colors())


def phone_details(orientation: int = 6) -> Image.Exif:
    """What a phone writes into a photo: its name, the time and the place."""
    exif = Image.Exif()
    exif[0x0112] = orientation
    exif[0x010F] = SECRET
    exif[0x0132] = "2026:06:01 10:00:00"
    # GPS: 27 degrees north, 82 west, somewhere in the sea.
    exif[0x8825] = {1: "N", 2: (27.0, 0.0, 0.0), 3: "W", 4: (82.0, 0.0, 0.0)}
    return exif


def new_key() -> str:
    return str(uuid.uuid4())


def add(
    client: TestClient, path: str, content: Any = PHOTO, name: str | None = None, **headers: str
) -> Response:
    """Send a file. path is without the key, like /api/cars/1/photos, or ends with one."""
    if path.rsplit("/", 1)[-1].count("-") != 4:
        path = f"{path}/{new_key()}"
    if name is not None:
        headers["X-File-Name"] = name
    return client.put(path, content=content, headers=headers)


def on_disk(files_dir: Path) -> list[str]:
    """Every file in the volume, like stored/<name>.small."""
    return sorted(
        str(path.relative_to(files_dir)) for path in files_dir.rglob("*") if path.is_file()
    )


def open_gate(status_dir: Path) -> None:
    time = (datetime.now(UTC) - timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    (status_dir / "last-backup").write_text(f"{time} 1a2b3c4d\n")
    (status_dir / "last-restore-test").write_text(f"{time} 1a2b3c4d\n")
    (status_dir / "files-restore-proof").write_text(f"{time} {'ab' * 20} 3\n")


def build_file(user: User, **fields: Any) -> StoredFile:
    """An unsaved row of a photo, without anything on disk. Needs a car_id or an expense_id."""
    values: dict[str, Any] = {
        "key": uuid.uuid4(),
        "stored_name": uuid.uuid4().hex,
        "media_type": MediaType.PHOTO,
        "size_bytes": 2_000,
        "sha256": "0" * 64,
        "small_size_bytes": 500,
        "small_sha256": "1" * 64,
        "width": 64,
        "height": 32,
        "original_name": "made-up.jpg",
    }
    return StoredFile(user_id=user.id, **(values | fields))
