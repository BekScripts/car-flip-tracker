"""Makes a new JPEG and a small one from a photo. Started by app/photos.py as its own process:

    python -m app.photo_worker SOURCE PHOTO SMALL

A photo can be made to break or exhaust the library that reads it. Here that only ends this
process, which has no database password and gives all of its memory back. It prints one line of
JSON: the size of the photo, or why it was refused.
"""

import contextlib
import io
import json
import sys
from pathlib import Path

from PIL import Image, ImageCms
from pillow_heif import register_heif_opener

# The only formats that Pillow may try. A JPEG with several pictures in it opens as MPO.
FORMATS = ("JPEG", "PNG", "WEBP", "HEIF")
MAX_PIXELS = 50_000_000
# Reading a WebP takes about twice the memory. No phone camera makes larger ones.
MAX_WEBP_PIXELS = 25_000_000
MAX_SIDE = 2560
MAX_SMALL_SIDE = 480
JPEG_QUALITY = 85
MAX_MEMORY = 800 * 1024 * 1024

ORIENTATION = 0x0112
# How to turn a photo upright, by its orientation. 1 is upright.
TURNS = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}


class Refused(Exception):
    """The photo is not accepted. The message is for the user."""


def limit_process() -> None:
    """Give up before the server runs out of memory, and be the first to be stopped when it does,
    not the database. Only on Linux, where the app runs."""
    if sys.platform != "linux":
        return
    import resource

    resource.setrlimit(resource.RLIMIT_DATA, (MAX_MEMORY, MAX_MEMORY))
    with contextlib.suppress(OSError):
        Path("/proc/self/oom_score_adj").write_text("1000")


def check_pixels(image: Image.Image) -> None:
    limit = MAX_WEBP_PIXELS if image.format == "WEBP" else MAX_PIXELS
    if image.width * image.height > limit:
        kind = "WebP photo" if image.format == "WEBP" else "photo"
        raise Refused(f"This {kind} has more than {limit // 1_000_000} megapixels.")


def fit(size: tuple[int, int], longest: int) -> tuple[int, int]:
    """The size with the longest side at most this, and at least 1 pixel on the other."""
    scale = min(1, longest / max(size))
    width, height = (max(1, round(side * scale)) for side in size)
    return width, height


def orientation_of(image: Image.Image) -> int:
    """Damaged details do not make a good photo unreadable. HEIC is already upright, and says so."""
    try:
        return int(image.getexif().get(ORIENTATION, 1))
    except Exception:
        return 1


def in_srgb(image: Image.Image, profile: bytes | None) -> Image.Image:
    """The colors as the photo's own color profile means them. Without a usable one, as they are."""
    if profile:
        try:
            converted = ImageCms.profileToProfile(
                image, io.BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB"
            )
        except ImageCms.PyCMSError, OSError, ValueError:
            converted = None
        if converted is not None:
            return converted
    return image.convert("RGB")


def new_photo(image: Image.Image) -> Image.Image:
    """The pixels of the loaded photo in a new image: upright, in sRGB and on white.

    Nothing else can come along. Pillow would otherwise save what it knows about the photo again,
    such as its comment.
    """
    profile = image.info.get("icc_profile")
    orientation = orientation_of(image)
    alpha = None
    if image.has_transparency_data:
        # Not when it is that already, because that would only make a copy.
        image = image if image.mode == "RGBA" else image.convert("RGBA")
    elif image.mode in ("1", "P"):
        image = image.convert("RGB")
    # Made smaller first, so that every step after it needs little memory.
    image = image.resize(fit(image.size, MAX_SIDE), Image.Resampling.LANCZOS)
    if image.mode.startswith("I"):
        # 16 bits of gray. Without this everything brighter than 255 would be white.
        image = image.convert("I").point(lambda value: value * (1 / 256)).convert("L")
    if image.mode == "RGBA":
        alpha = image.getchannel("A")
        image = image.convert("RGB")
    canvas = Image.new("RGB", image.size, "white")
    canvas.paste(in_srgb(image, profile), mask=alpha)
    turn = TURNS.get(orientation)
    return canvas if turn is None else canvas.transpose(turn)


def convert(source: Path, photo: Path, small: Path) -> tuple[int, int]:
    # Without the small previews inside a HEIC, so that the whole photo is always read.
    register_heif_opener(thumbnails=False, depth_images=False, aux_images=False)
    # check_pixels() has the limits.
    Image.MAX_IMAGE_PIXELS = None
    try:
        with Image.open(source, formats=FORMATS) as image:
            check_pixels(image)
            # The whole photo, so that a cut one is refused.
            image.load()
            check_pixels(image)
            made = new_photo(image)
    except Refused:
        raise
    except MemoryError:
        raise Refused("This photo needs too much memory. Send a smaller one.") from None
    except Exception:
        raise Refused("This photo is damaged, or not a JPEG, PNG, WebP or HEIC.") from None
    made.save(photo, "JPEG", quality=JPEG_QUALITY)
    preview = made.resize(fit(made.size, MAX_SMALL_SIDE), Image.Resampling.LANCZOS)
    preview.save(small, "JPEG", quality=JPEG_QUALITY)
    return made.size


def main(arguments: list[str]) -> None:
    source, photo, small = map(Path, arguments)
    limit_process()
    try:
        width, height = convert(source, photo, small)
    except Refused as exc:
        print(json.dumps({"refused": str(exc)}))
    else:
        print(json.dumps({"width": width, "height": height}))


if __name__ == "__main__":
    main(sys.argv[1:])
