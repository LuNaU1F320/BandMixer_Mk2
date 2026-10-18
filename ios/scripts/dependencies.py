"""Download pinned build inputs. All generated files remain under ios/build/deps."""
import hashlib
import json
import pathlib
import tarfile
import urllib.request
import zipfile

IOS = pathlib.Path(__file__).resolve().parents[1]
config = json.loads((IOS / "dependencies.json").read_text())
root = IOS / "build/deps"
root.mkdir(parents=True, exist_ok=True)
for name in ("flac", "xcodegen"):
    spec = config[name]
    archive = root / (name + ".download")
    if not archive.exists() or hashlib.file_digest(archive.open("rb"), "sha256").hexdigest() != spec["sha256"]:
        with urllib.request.urlopen(spec["url"], timeout=60) as response:
            archive.write_bytes(response.read())
    assert hashlib.file_digest(archive.open("rb"), "sha256").hexdigest() == spec["sha256"], f"{name} checksum mismatch"
    if name == "flac":
        target = root / "flac"
        if not target.exists():
            with tarfile.open(archive) as bundle:
                members = bundle.getmembers()
                prefix = members[0].name.split('/')[0] + '/'
                for member in members:
                    if member.name.startswith(prefix) and member.name != prefix:
                        member.name = member.name[len(prefix):]
                        if member.name:
                            bundle.extract(member, target, filter="data")
    else:
        with zipfile.ZipFile(archive) as bundle:
            for entry in bundle.infolist():
                if entry.filename.endswith('/xcodegen') and not entry.is_dir():
                    binary = root / 'xcodegen'
                    binary.write_bytes(bundle.read(entry)); binary.chmod(0o755)
license_urls = {
    'ONNX-LICENSE.txt': 'https://raw.githubusercontent.com/microsoft/onnxruntime/v1.17.1/LICENSE',
    'YouTubeKit-LICENSE.txt': f"https://raw.githubusercontent.com/alexeichhorn/YouTubeKit/{config['youtubeKitRevision']}/LICENSE",
}
for name, url in license_urls.items():
    with urllib.request.urlopen(url, timeout=30) as response:
        (root / name).write_bytes(response.read())
print('Verified and extracted pinned FLAC/XcodeGen; staged dependency licenses')
