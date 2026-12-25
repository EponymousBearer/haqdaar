"""Draw our aid form with real handwriting pasted in, and save the answer key beside each image.

Internal test only. Needs, in test-forms/data/ (git-ignored):
  val.zip         IIIT-INDIC-HW-WORDS-Urdu, CC BY 4.0, https://ilocr.iiit.ac.in/dataset/24
  mnist-test.npz  MNIST test digits (arrays X, y)
Run:  python scripts/make-forms.py     -> test-forms/form-01.jpg, form-01.json, ...
The words are random dictionary words and the numbers are random, so no form describes a person.
"""
import io
import json
import random
import re
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

OUT = Path(__file__).resolve().parent.parent / "test-forms"
W, H, X0, ROW, TOP = 1240, 1500, 430, 140, 190
rng = random.Random(7)

words_zip = zipfile.ZipFile(OUT / "data" / "val.zip")
truth = [l.split("\t") for l in words_zip.read("val/val_gt.txt").decode("utf-8-sig").splitlines() if "\t" in l]
# Plain Urdu words of 3 to 7 letters: no punctuation, digits or vowel marks.
WORDS = [(n.split("/")[-1], t.strip()) for n, t in truth if re.fullmatch(r"[\u0621-\u064A\u0679-\u06D3]{3,7}", t.strip())]
mnist = np.load(OUT / "data" / "mnist-test.npz")
DIGITS = {d: np.flatnonzero(mnist["y"] == d) for d in range(10)}


def font(size):
    for name in ("arial.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            pass
    return ImageFont.load_default(size)


def word(height=84):
    """A handwritten word as grey ink on white, trimmed to the ink, and its transcription."""
    # Many scans keep pieces of the box the writer wrote in. Trim the edges, and if any ink still
    # touches them take another word: erasing it could remove letters and make the answer key wrong.
    while True:
        name, text = rng.choice(WORDS)
        img = ImageOps.autocontrast(Image.open(io.BytesIO(words_zip.read(f"val/images/{name}"))).convert("L"), cutoff=1)
        a = np.array(img.crop((int(img.width * .06), int(img.height * .08), int(img.width * .94), int(img.height * .92))))
        a[a > 190] = 255
        if min(a[0].min(), a[-1].min(), a[:, 0].min(), a[:, -1].min()) == 255 and (a < 255).mean() > .01:
            break
    img = Image.fromarray(a)
    box = ImageOps.invert(img).getbbox()
    img = img.crop(box) if box else img
    k = min(height / img.height, 230 / img.width)
    return img.resize((max(1, int(img.width * k)), max(1, int(img.height * k))), Image.LANCZOS), text


def paste(page, img, x, y):
    region = page.crop((x, y, x + img.width, y + img.height))
    ink = Image.new("RGB", img.size, (28, 40, 110))
    page.paste(Image.composite(region, ink, img), (x, y))


def write_words(page, y, count, cross_out=False):
    """Urdu runs right to left, so the first word goes on the right."""
    x, said = W - 90, []
    for i in range(count + (1 if cross_out else 0)):
        img, text = word()
        x -= img.width
        paste(page, img, x, y + (90 - img.height) // 2)
        if cross_out and i == 0:  # a mistake, struck through: it must not be read
            d, mid = ImageDraw.Draw(page), y + 45
            for k in (-9, 6):
                d.line((x - 8, mid + k + 6, x + img.width + 8, mid + k - 6), fill=(28, 40, 110), width=6)
            crossed.append(text)
        else:
            said.append(text)
        x -= 34
    return " ".join(said)


def write_digits(page, y, number):
    x = X0 + 15
    for c in number:
        img = ImageOps.invert(Image.fromarray(mnist["X"][rng.choice(DIGITS[int(c)])].reshape(28, 28))).resize((58, 58), Image.BICUBIC)
        paste(page, img, x, y + 16 + rng.randint(-3, 3))
        x += 54
    return number


def finish(page):
    """Light realism only: slight rotation, uneven light, noise, JPEG."""
    page = page.rotate(rng.uniform(-2, 2), expand=True, fillcolor=(120, 112, 100), resample=Image.BICUBIC)
    a = np.asarray(page).astype("float32")
    gx, gy = np.meshgrid(np.linspace(0, 1, a.shape[1]), np.linspace(0, 1, a.shape[0]))
    side = rng.random()
    a *= (0.72 + 0.28 * (side * gx + (1 - side) * gy))[..., None]
    a += np.random.default_rng(rng.randint(0, 9999)).normal(0, 5, a.shape)
    return Image.fromarray(a.clip(0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(0.6))


ROWS = ["name", "father_name", "cnic", "phone", "address", "area", "family_size", "need"]
LABELS = dict(name="Name", father_name="Father / husband", cnic="CNIC", phone="Phone", address="Address",
              area="Area", family_size="Family size", need="Need")
LEFT_EMPTY = {4: "phone", 9: "area"}
CROSSED = {7: "name"}
# family_size and need are never filled in, so on every form they must come back empty.

for n in range(1, 13):
    page, key, crossed = Image.new("RGB", (W, H), (246, 242, 230)), {}, []
    d = ImageDraw.Draw(page)
    d.text((70, 60), "AID REQUEST FORM (DEMO)", font=font(50), fill="black")
    for i, f in enumerate(ROWS):
        y = TOP + i * ROW
        d.text((70, y + 32), LABELS[f] + ":", font=font(34), fill="black")
        d.line((X0, y + 100, W - 70, y + 100), fill=(150, 150, 150), width=2)
        if f in ("family_size", "need") or LEFT_EMPTY.get(n) == f:
            key[f] = ""
        elif f == "cnic":
            key[f] = write_digits(page, y, "9" + "".join(rng.choice("0123456789") for _ in range(12)))
        elif f == "phone":
            key[f] = write_digits(page, y, "039" + "".join(rng.choice("0123456789") for _ in range(8)))
        else:
            key[f] = write_words(page, y, {"name": 2, "father_name": 2, "address": 3, "area": 1}[f], CROSSED.get(n) == f)
    finish(page).save(OUT / f"form-{n:02}.jpg", quality=70)
    (OUT / f"form-{n:02}.json").write_text(json.dumps({"answers": key, "crossed_out": crossed}, ensure_ascii=False, indent=1), encoding="utf8")
print(f"12 forms in {OUT}; {len(WORDS)} usable words")
