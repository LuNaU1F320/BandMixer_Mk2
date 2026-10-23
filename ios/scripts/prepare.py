"""Stage immutable Android assets and fixtures without editing Android or PC sources."""
import hashlib
import json
import pathlib
import shutil
import subprocess
import sys
import os
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
IOS = ROOT / "ios"
project = (IOS / "project.yml").read_text(encoding="utf-8")
version = re.search(r"MARKETING_VERSION:\s*(\S+)", project).group(1)
build = re.search(r"CURRENT_PROJECT_VERSION:\s*(\d+)", project).group(1)
patch_notes = (IOS / "PATCH_NOTES.md").read_text(encoding="utf-8")
release_heading = f"## {version} ({build}) — "
if sum(line.startswith(release_heading) for line in patch_notes.splitlines()) != 1:
    raise SystemExit(f"Add exactly one patch notes section: {release_heading}")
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
shutil.copyfile(IOS / "PATCH_NOTES.md", resources / "web/patch-notes.md")
# Apply the approved iOS layout after the shared stylesheet.
shutil.copyfile(IOS / "Resources/Layout.css", resources / "web/ios-layout.css")
shutil.copyfile(IOS / "Resources/Presentation.js", resources / "web/ios-presentation.js")
web_page = resources / "web/index.html"
web_page.write_text(web_page.read_text(encoding="utf-8").replace(
    "</head>", '<link rel="stylesheet" href="ios-layout.css"><script defer src="ios-presentation.js"></script></head>'), encoding="utf-8")
# The shared screen's library thumbnails must use the iOS local scheme.
web_script = resources / "web/app.js"
web_source = web_script.read_text(encoding="utf-8")
assert web_source.count("https://appassets.androidplatform.net/local-library/") == 1
web_script.write_text(web_source.replace("https://appassets.androidplatform.net/local-library/", "bandmixer://app/library/"), encoding="utf-8")
fixtures = IOS / "build/fixtures"
shutil.copytree(ROOT / "android/app/src/androidTest/assets/reference", fixtures, dirs_exist_ok=True)
(fixtures / "smoke.json").write_text(json.dumps({"enabled": os.environ.get("BANDMIXER_YOUTUBE_SMOKE") == "1"}))
icon = resources / "Assets.xcassets/AppIcon.appiconset"
icon.mkdir(parents=True, exist_ok=True)
source_icon = ROOT / "android/app/src/main/res/drawable/ic_launcher.png"
shutil.copyfile(source_icon, icon / "AppIcon.png")
if sys.platform == "darwin":
    queue_checks = IOS / "build/queue-checks"
    subprocess.run(["swiftc", str(IOS / "Sources/YouTubeSeparationQueue.swift"), str(IOS / "Tests/QueueChecks.swift"), "-o", str(queue_checks)], check=True)
    subprocess.run([str(queue_checks)], check=True)
    # Export the existing artwork as an opaque iOS icon; preserve its source.
    subprocess.run(["swift", str(IOS / "scripts/export-icon.swift"), str(source_icon), str(icon / "AppIcon.png")], check=True)
(icon / "Contents.json").write_text(json.dumps({"images": [{"filename": "AppIcon.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"}], "info": {"author": "xcode", "version": 1}}))
print(f"Verified SCNet {model['sha256']}; staged web/model/licenses/fixtures/icon in ios/build")
