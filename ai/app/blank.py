"""A cheap local check, run before the reader: does this photo have any writing on it at all?

Each pixel is compared with the average of its surroundings, not with a fixed grey level,
so a dark or unevenly lit sheet does not look like ink.
"""
from PIL import Image, ImageChops, ImageFilter, ImageOps

# Measured on generated sheets: blank, ruled, dim or shadowed paper all read 0.000%; one name in poor
# light 0.13%; faint pencil in poor light 0.04%; a filled form 4-8%. Kept low on purpose: a blank that
# slips through (paper edges on a dark desk read 3.7%) is still caught by has_handwriting.
BLANK_BELOW = 0.0003

DARKER_BY = 25  # grey levels (0-255) below the local background to count as ink


def ink_share(path: str) -> float:
    """Share of pixels, 0 to 1, that are clearly darker than the paper around them."""
    img = ImageOps.exif_transpose(Image.open(path)).convert("L")
    img.thumbnail((1000, 1000))
    img = img.filter(ImageFilter.GaussianBlur(1))  # remove sensor and JPEG noise
    darker = ImageChops.subtract(img.filter(ImageFilter.BoxBlur(20)), img)
    return sum(darker.histogram()[DARKER_BY:]) / (img.width * img.height)


def looks_blank(path: str) -> bool:
    return ink_share(path) < BLANK_BELOW
