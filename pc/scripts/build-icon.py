"""Render the app-owned blue waveform icon at Windows ICO sizes."""
from pathlib import Path
from PIL import Image, ImageDraw
ROOT = Path(__file__).resolve().parents[1]
scale = 4
im = Image.new("RGBA", (256 * scale, 256 * scale), (0, 0, 0, 0))
def rect(box): return tuple(int(n * scale) for n in box)
d = ImageDraw.Draw(im)
d.rounded_rectangle(rect((0, 0, 256, 256)), radius=54 * scale, fill="#071427")
mask = Image.new("L", im.size); ImageDraw.Draw(mask).rounded_rectangle(rect((13, 13, 243, 243)), radius=43 * scale, fill=255)
gradient = Image.new("RGBA", im.size); gd = ImageDraw.Draw(gradient)
for y in range(im.height):
    t = y / (im.height - 1)
    color = tuple(round(a * (1 - t) + b * t) for a, b in zip((51, 136, 187), (7, 29, 57))) + (255,)
    gd.line((0, y, im.width, y), fill=color)
im.paste(gradient, (0, 0), mask)
d = ImageDraw.Draw(im)
for line in [((30, 204), (205, 29)), ((58, 232), (232, 58))]: d.line([rect(p) for p in line], fill="#265b80", width=2 * scale)
points = [(34, 143), (58, 143), (76, 96), (104, 184), (132, 58), (159, 168), (179, 124), (222, 124)]
d.line([rect(p) for p in points], fill="#b8e9ff", width=13 * scale, joint="curve")
for x, y in points: d.ellipse(rect((x - 6.5, y - 6.5, x + 6.5, y + 6.5)), fill="#b8e9ff")
for line in [[(36, 66), (36, 37), (65, 37)], [(191, 219), (219, 219), (219, 191)]]: d.line([rect(p) for p in line], fill="#91daff", width=4 * scale)
im = im.resize((256, 256), Image.Resampling.LANCZOS)
out = ROOT / "src-tauri/icons"; out.mkdir(exist_ok=True)
im.save(out / "icon.png")
im.save(out / "icon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
