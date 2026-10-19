"""Package a verified device Archive for local re-signing by a free account."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import stat
import zipfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("archive", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
apps = list((args.archive / "Products/Applications").glob("*.app"))
if len(apps) != 1:
    raise SystemExit("Expected exactly one device app in the Archive")
app = apps[0]
info = plistlib.loads((app / "Info.plist").read_bytes())
if info.get("CFBundleSupportedPlatforms") != ["iPhoneOS"]:
    raise SystemExit("A device Archive is required; simulator apps cannot be installed")
files = sorted(app.rglob("*"))
if any(file.is_symlink() for file in files):
    raise SystemExit("Package symlink-containing Archives on macOS instead")
args.output.parent.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(args.output, "x", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for file in files:
        if not file.is_file():
            continue
        data = file.read_bytes()
        entry = zipfile.ZipInfo(f"Payload/{app.name}/{file.relative_to(app).as_posix()}")
        entry.create_system = 3
        macho = data[:4] in (bytes.fromhex("cffaedfe"), bytes.fromhex("cefaedfe"), bytes.fromhex("cafebabe"), bytes.fromhex("bebafeca"))
        entry.external_attr = (stat.S_IFREG | (0o755 if macho else 0o644)) << 16
        entry.compress_type = zipfile.ZIP_DEFLATED
        archive.writestr(entry, data)
with zipfile.ZipFile(args.output) as archive:
    assert archive.testzip() is None, "IPA CRC validation failed"
    prefix = f"Payload/{app.name}/"
    contract = json.loads(archive.read(prefix + "models/model.json"))
    assert hashlib.sha256(archive.read(prefix + "models/" + contract["file"])).hexdigest() == contract["sha256"]
    assert ((archive.getinfo(prefix + info["CFBundleExecutable"]).external_attr >> 16) & 0o777) == 0o755
# New builds carry their source patch notes; older Archives remain packageable.
notes_path = args.output.with_suffix(".md")
with zipfile.ZipFile(args.output) as archive:
    bundled_notes = prefix + "web/patch-notes.md"
    if bundled_notes in archive.namelist():
        with notes_path.open("xb") as notes_file:
            notes_file.write(archive.read(bundled_notes))
print(json.dumps({"ipa": str(args.output.resolve()), "version": info["CFBundleShortVersionString"], "build": info["CFBundleVersion"], "bytes": args.output.stat().st_size, "sha256": hashlib.sha256(args.output.read_bytes()).hexdigest(), "signing": "unsigned; local account re-signing required"}))
