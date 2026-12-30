"""Decode untrusted input in an isolated process and emit only sanitized WebP."""
import io
import sys
from PIL import Image, ImageOps

mime = sys.argv[1]
data = sys.stdin.buffer.read(5 * 1024 * 1024 + 1)
if not 0 < len(data) <= 5 * 1024 * 1024:
    sys.exit(2)
try:
    formats = ["JPEG", "PNG", "WEBP"]
    with Image.open(io.BytesIO(data), formats=formats) as image:
        if (Image.MIME[image.format] != mime or max(image.size) > 8192
                or image.width * image.height > 24000000
                or getattr(image, "is_animated", False)):
            sys.exit(2)
        image.verify()
    with Image.open(io.BytesIO(data), formats=formats) as image:
        image.load()
        output = ImageOps.exif_transpose(image)
        output.thumbnail((2560, 2560), Image.Resampling.LANCZOS)
        output = output.convert("RGBA" if output.has_transparency_data else "RGB")
        output.info.clear()
except Exception:
    sys.exit(2)
output.save(sys.stdout.buffer, "WEBP", quality=90, method=5)
