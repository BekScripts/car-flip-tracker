"""What the server makes of a photo, in the process that converts it."""

import asyncio
import subprocess
import sys
import time
from pathlib import Path

import pytest
from PIL import Image, ImageCms, ImageOps
from PIL.PngImagePlugin import PngInfo

from app import photo_worker, photos
from tests.pictures import (
    BLUE,
    PHOTO,
    RED,
    SECRET,
    opened,
    phone_details,
    saved,
    two_colors,
)


def convert(tmp_path: Path, content: bytes) -> tuple[Image.Image, Image.Image, bytes]:
    """The photo and its small version, and the bytes of both."""
    source, photo, small = (tmp_path / name for name in ("source", "photo", "small"))
    source.write_bytes(content)
    size = photos.convert(source, photo, small)
    made, preview = opened(photo.read_bytes()), opened(small.read_bytes())
    for image in (made, preview):
        assert (image.format, image.mode) == ("JPEG", "RGB")
    assert made.size == size
    return made, preview, photo.read_bytes() + small.read_bytes()


def refused(tmp_path: Path, content: bytes) -> str:
    with pytest.raises(photos.Refused) as exc_info:
        convert(tmp_path, content)
    assert not (tmp_path / "photo").exists()
    return str(exc_info.value)


def near(image: Image.Image, spot: tuple[int, int], color: tuple[int, int, int]) -> bool:
    found = image.getpixel(spot)
    assert isinstance(found, tuple)
    return all(abs(a - b) < 25 for a, b in zip(found, color, strict=True))


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP", "HEIF"])
def test_each_format(tmp_path: Path, kind: str) -> None:
    made, preview, _ = convert(tmp_path, saved(two_colors((1000, 500)), kind))

    assert (made.size, preview.size) == ((1000, 500), (480, 240))
    assert near(made, (100, 250), BLUE) and near(made, (900, 250), RED)
    assert near(preview, (40, 120), BLUE) and near(preview, (440, 120), RED)


@pytest.mark.parametrize("kind", ["JPEG", "HEIF"])
def test_a_phone_photo_is_upright_and_without_its_details(tmp_path: Path, kind: str) -> None:
    # As bytes, because only then the HEIC also gets its own mark to turn it, as phones write it.
    exif = phone_details(orientation=6).tobytes()
    content = saved(two_colors((600, 300)), kind, exif=exif)
    assert SECRET.encode() in content

    made, preview, written = convert(tmp_path, content)

    # Turned a quarter to the right, so the left half is now on top.
    assert (made.size, preview.size) == ((300, 600), (240, 480))
    assert near(made, (150, 50), BLUE) and near(made, (150, 550), RED)
    for image in (made, preview):
        assert not image.getexif()
        assert set(image.info) <= {"jfif", "jfif_version", "jfif_unit", "jfif_density"}
    assert SECRET.encode() not in written and b"Exif" not in written


@pytest.mark.parametrize("orientation", range(1, 9))
def test_every_orientation(tmp_path: Path, orientation: int) -> None:
    """Pillow knows how to turn each back, so what it makes is what we should make."""
    image = two_colors((80, 40))
    image.paste((30, 220, 30), (0, 0, 40, 20))
    exif = phone_details(orientation)
    content = saved(image, quality=95, exif=exif)
    expected = ImageOps.exif_transpose(opened(content))

    made, _, _ = convert(tmp_path, content)

    assert made.size == expected.size
    width, height = made.size
    for spot in [(9, 9), (width - 9, 9), (9, height - 9), (width - 9, height - 9)]:
        color = expected.getpixel(spot)
        assert isinstance(color, tuple)
        assert near(made, spot, color)


def test_comments_and_text_are_gone(tmp_path: Path) -> None:
    text = PngInfo()
    text.add_text("Comment", SECRET)
    for content in [
        saved(two_colors(), comment=SECRET.encode()),
        saved(two_colors(), "PNG", pnginfo=text),
        saved(two_colors(), xmp=SECRET.encode()),
        PHOTO + b"<script>" + SECRET.encode() + b"</script>",
    ]:
        assert SECRET.encode() in content

        made, _, written = convert(tmp_path, content)

        assert SECRET.encode() not in written and b"script" not in written
        assert "comment" not in made.info


def test_transparent_becomes_white(tmp_path: Path) -> None:
    image = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
    image.paste((*RED, 255), (32, 0, 64, 32))
    for content in [
        saved(image, "PNG"),
        saved(image, "WEBP", lossless=True),
        saved(image.convert("LA"), "PNG"),
        saved(image.quantize(), "PNG"),
    ]:
        made, _, _ = convert(tmp_path, content)

        assert near(made, (8, 16), (255, 255, 255))
        assert not near(made, (56, 16), (255, 255, 255))


def test_gray_with_16_bits_keeps_its_shades(tmp_path: Path) -> None:
    image = Image.new("I;16", (64, 32), 0x8000)

    made, _, _ = convert(tmp_path, saved(image, "PNG"))

    assert near(made, (8, 16), (128, 128, 128))


@pytest.mark.parametrize("mode", ["1", "L", "P", "CMYK"])
def test_other_colors(tmp_path: Path, mode: str) -> None:
    kind = "JPEG" if mode == "CMYK" else "PNG"

    made, _, _ = convert(tmp_path, saved(Image.new(mode, (64, 32), 0), kind))

    assert made.size == (64, 32)


def test_a_color_profile_is_used_and_not_kept(tmp_path: Path) -> None:
    lab = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    made, _, _ = convert(tmp_path, saved(two_colors(), icc_profile=lab))
    assert near(made, (8, 16), BLUE)
    assert "icc_profile" not in made.info

    # A damaged one, and one for other colors, are not a reason to refuse a photo.
    for image, profile in [(two_colors(), b"broken"), (two_colors(mode="L"), lab)]:
        made, _, _ = convert(tmp_path, saved(image, icc_profile=profile))
        assert made.size == (64, 32)


def test_only_the_first_picture(tmp_path: Path) -> None:
    first, second = Image.new("RGB", (64, 32), BLUE), Image.new("RGB", (64, 32), RED)
    for kind in ["PNG", "WEBP", "MPO", "HEIF"]:
        content = saved(first, kind, save_all=True, append_images=[second])

        made, _, _ = convert(tmp_path, content)

        assert near(made, (32, 16), BLUE), kind


def test_a_large_photo_is_made_smaller_and_a_small_one_not_larger(tmp_path: Path) -> None:
    made, preview, _ = convert(tmp_path, saved(two_colors((4000, 3000))))
    assert (made.size, preview.size) == ((2560, 1920), (480, 360))

    made, preview, _ = convert(tmp_path, saved(two_colors((20, 10))))
    assert made.size == preview.size == (20, 10)


@pytest.mark.parametrize("size", [(9000, 2), (2, 9000)])
def test_a_very_wide_photo_keeps_at_least_one_pixel(tmp_path: Path, size: tuple[int, int]) -> None:
    made, preview, _ = convert(tmp_path, saved(Image.new("RGB", size), "PNG"))

    assert (min(made.size), max(made.size)) == (1, 2560)
    assert (min(preview.size), max(preview.size)) == (1, 480)


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP", "HEIF"])
def test_a_cut_photo_is_refused(tmp_path: Path, kind: str) -> None:
    noise = Image.effect_noise((400, 300), 80).convert("RGB")
    content = saved(noise, kind)

    assert "damaged" in refused(tmp_path, content[: len(content) * 2 // 3])


def test_other_formats_are_refused(tmp_path: Path) -> None:
    for content in [
        b"",
        b"<html><script>alert(1)</script></html>",
        b"\xff\xd8\xff" + b"<script>" * 100,
        saved(two_colors(), "GIF"),
        saved(two_colors(), "TIFF"),
        saved(two_colors(), "BMP"),
        saved(two_colors(), "AVIF"),
    ]:
        assert "damaged" in refused(tmp_path, content)


def test_too_many_pixels(tmp_path: Path) -> None:
    # One color is a small file, whatever its size.
    over = saved(Image.new("1", (10_001, 5_000)), "PNG")
    assert refused(tmp_path, over) == "This photo has more than 50 megapixels."

    over = saved(Image.new("L", (5_001, 5_000)), "WEBP")
    assert refused(tmp_path, over) == "This WebP photo has more than 25 megapixels."


# From /proc, because the figure of getrusage() starts at the peak of the process that started it.
MEASURE = """
import re, sys
from pathlib import Path
from app import photo_worker
photo_worker.limit_process()
photo_worker.convert(*map(Path, sys.argv[1:]))
print(re.search(r"VmHWM:\\s+(\\d+) kB", Path("/proc/self/status").read_text())[1])
"""


@pytest.mark.skipif(sys.platform != "linux", reason="memory is only limited on Linux")
@pytest.mark.parametrize(
    ("kind", "mode", "size"),
    [
        ("JPEG", "RGB", (8660, 5773)),
        ("PNG", "RGBA", (8660, 5773)),
        ("WEBP", "RGBA", (6100, 4098)),
        ("HEIF", "RGB", (8660, 5773)),
    ],
)
def test_the_largest_photo_of_each_format_fits_in_the_memory(
    tmp_path: Path, kind: str, mode: str, size: tuple[int, int]
) -> None:
    source = tmp_path / "source"
    source.write_bytes(saved(Image.new(mode, size, "teal"), kind))

    done = subprocess.run(
        [sys.executable, "-c", MEASURE, str(source), str(tmp_path / "a"), str(tmp_path / "b")],
        cwd=photos.BACKEND_DIR,
        capture_output=True,
        text=True,
        timeout=60,
    )

    assert done.returncode == 0, done.stderr
    peak = int(done.stdout) * 1024
    print(f"{kind}: {peak // 1024**2} MB")
    assert peak < photo_worker.MAX_MEMORY


# When the other process does not end well


@pytest.fixture
def worker(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):  # noqa: ANN201
    """Replaces the program that converts."""

    def use(program: str) -> None:
        monkeypatch.setattr(photos, "WORKER", (sys.executable, "-c", program))

    return use


@pytest.mark.parametrize(
    "program",
    [
        "import os, signal; os.kill(os.getpid(), signal.SIGKILL)",
        "import os; os.abort()",
        "raise MemoryError",
    ],
)
def test_a_process_that_dies_only_refuses_the_photo(tmp_path: Path, worker, program: str) -> None:
    worker(program)

    assert "could not be converted" in refused(tmp_path, PHOTO)


def test_a_process_that_takes_too_long_is_stopped(
    tmp_path: Path, worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(photos, "CONVERT_SECONDS", 0.5)
    worker("import time; time.sleep(60)")
    started = time.monotonic()

    assert "too long" in refused(tmp_path, PHOTO)
    assert time.monotonic() - started < 10


@pytest.mark.skipif(sys.platform != "linux", reason="memory is only limited on Linux")
def test_a_process_that_needs_too_much_memory_is_refused(tmp_path: Path, worker) -> None:
    worker("from app import photo_worker as w; w.limit_process(); bytearray(2 * w.MAX_MEMORY)")

    assert "could not be converted" in refused(tmp_path, PHOTO)


def test_the_process_does_not_get_the_password(
    tmp_path: Path, worker, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("POSTGRES_PASSWORD", SECRET)
    worker(
        "import os, json; print(json.dumps({'refused': str('POSTGRES_PASSWORD' in os.environ)}))"
    )

    assert refused(tmp_path, PHOTO) == "False"


# One at a time


def take_slot() -> None:
    async def take() -> None:
        async with photos.conversion_slot():
            pass

    asyncio.run(take())


def test_the_slot_is_waited_for_and_given_back(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(photos, "WAIT_SECONDS", 0.3)
    with photos._slot, pytest.raises(photos.Busy):
        take_slot()
    take_slot()

    async def two() -> list[str]:
        order = []

        async def one(name: str) -> None:
            async with photos.conversion_slot():
                order.append(f"{name} in")
                await asyncio.sleep(0.15)
                order.append(f"{name} out")

        await asyncio.gather(one("a"), one("b"))
        return order

    monkeypatch.setattr(photos, "WAIT_SECONDS", 5)
    assert asyncio.run(two()) == ["a in", "a out", "b in", "b out"]


def test_too_little_memory_is_busy(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    meminfo = tmp_path / "meminfo"
    monkeypatch.setattr(photos, "MEMINFO", meminfo)

    meminfo.write_text("MemTotal: 9999999 kB\nMemAvailable:    1048575 kB\n")
    with pytest.raises(photos.Busy):
        take_slot()

    # The slot was given back. Without the file or its line, there is nothing to check.
    for text in ["MemAvailable:    1048576 kB\n", "MemTotal: 1 kB\n", "MemAvailable: ?\n"]:
        meminfo.write_text(text)
        take_slot()
    meminfo.unlink()
    take_slot()
