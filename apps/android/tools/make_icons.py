#!/usr/bin/env python3
"""Generates the Android launcher icons from apps/client/public/icon-512.png.

Adaptive icon (Android 8+): background = the icon's purple gradient, foreground = the white "L"
shrunk into the safe zone (so round/squircle masks don't cut it), monochrome = the same "L" for
Android 13 themed icons. Plus legacy square/round PNGs. Run from anywhere:
    python3 apps/android/tools/make_icons.py
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

HERE = Path(__file__).resolve().parent
SRC = HERE.parents[1] / "client" / "public" / "icon-512.png"
RES = HERE.parent / "app" / "src" / "main" / "res"

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

icon = Image.open(SRC).convert("RGB")
W, H = icon.size

# The background gradient runs diagonally; sample its two ends.
c0 = icon.getpixel((2, 2))
c1 = icon.getpixel((W - 3, H - 3))


def gradient(size):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            px[x, y] = tuple(round(c0[i] + (c1[i] - c0[i]) * t) for i in range(3))
    return img


# Alpha of the white "L": how far each pixel is lifted from the gradient towards white (green channel).
bg = gradient(W)
g_icon = icon.getchannel("G")
g_bg = bg.getchannel("G")
diff = ImageChops.subtract(g_icon, g_bg)
span = 255 - max(c0[1], c1[1])
mask = diff.point(lambda v: max(0, min(255, round(v * 255 / span))))
mask = mask.point(lambda v: 0 if v < 12 else v)
bbox = mask.getbbox()
glyph = mask.crop(bbox)


def foreground(size, color=(255, 255, 255)):
    """The L centred on a transparent 108dp layer, about 48% of the layer tall."""
    gw, gh = glyph.size
    target_h = size * 0.48
    scale = target_h / gh
    resized = glyph.resize((max(1, round(gw * scale)), max(1, round(gh * scale))), Image.LANCZOS)
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    solid = Image.new("RGBA", resized.size, color + (255,))
    layer.paste(solid, ((size - resized.width) // 2, (size - resized.height) // 2), resized)
    return layer


def rounded(img, radius_frac):
    size = img.width
    m = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=round(size * 4 * radius_frac), fill=255)
    m = m.resize((size, size), Image.LANCZOS)
    out = img.convert("RGBA")
    out.putalpha(m)
    return out


for name, f in DENSITIES.items():
    d = RES / f"mipmap-{name}"
    d.mkdir(parents=True, exist_ok=True)
    layer = round(108 * f)
    gradient(layer).save(d / "ic_launcher_background.png", optimize=True)
    foreground(layer).save(d / "ic_launcher_foreground.png", optimize=True)
    foreground(layer).save(d / "ic_launcher_monochrome.png", optimize=True)
    legacy = round(48 * f)
    full = icon.resize((legacy, legacy), Image.LANCZOS)
    rounded(full, 0.2).save(d / "ic_launcher.png", optimize=True)
    rounded(full, 0.5).save(d / "ic_launcher_round.png", optimize=True)

anydpi = RES / "mipmap-anydpi-v26"
anydpi.mkdir(parents=True, exist_ok=True)
xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background" />
    <foreground android:drawable="@mipmap/ic_launcher_foreground" />
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />
</adaptive-icon>
"""
for n in ("ic_launcher.xml", "ic_launcher_round.xml"):
    (anydpi / n).write_text(xml)
print("bbox", bbox, "colors", c0, c1)
