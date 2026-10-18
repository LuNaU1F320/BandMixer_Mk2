"""Stage immutable Android assets and fixtures without editing Android or PC sources."""
import hashlib
import json
import pathlib
import shutil
import struct
import zlib
import os

ROOT = pathlib.Path(__file__).resolve().parents[2]
IOS = ROOT / "ios"
assets = ROOT / "android/app/src/main/assets"
model = json.loads((assets / "models/model.json").read_text())
binary = assets / "models" / model["file"]
assert binary.stat().st_size == model["bytes"], "SCNet model size mismatch"
assert hashlib.file_digest(binary.open("rb"), "sha256").hexdigest() == model["sha256"], "SCNet model SHA-256 mismatch"
resources = IOS / "build/resources"
resources.mkdir(parents=True, exist_ok=True)
for name in ("web", "models", "licenses"):
    if (assets / name).exists():
        shutil.copytree(assets / name, resources / name, dirs_exist_ok=True)
fixtures = IOS / "build/fixtures"
shutil.copytree(ROOT / "android/app/src/androidTest/assets/reference", fixtures, dirs_exist_ok=True)
(fixtures / "smoke.json").write_text(json.dumps({"enabled": os.environ.get("BANDMIXER_YOUTUBE_SMOKE") == "1"}))
icon = resources / "Assets.xcassets/AppIcon.appiconset"
icon.mkdir(parents=True, exist_ok=True)
# Build a simple opaque app icon; no external image or font dependency.
rows = bytearray()
for y in range(1024):
    rows.append(0)
    for x in range(1024):
        bar = any(abs(x - center) < 43 and abs(y - 512) < height for center, height in [(272, 130), (432, 265), (592, 190), (752, 100)])
        rows.extend((243, 248, 255) if bar else (35, 86, 154))
def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1024, 1024, 8, 2, 0, 0, 0))
png += chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")
(icon / "AppIcon.png").write_bytes(png)
(icon / "Contents.json").write_text(json.dumps({"images": [{"filename": "AppIcon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}], "info": {"author": "xcode", "version": 1}}))
print(f"Verified SCNet {model['sha256']}; staged web/model/licenses/fixtures/icon in ios/build")
