"""Prepare embedded Python, CPU-only inference packages and offline model cache."""
from pathlib import Path
import argparse
import hashlib
import importlib.metadata
import json
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
RESOURCES = ROOT / "src-tauri/resources"
RUNTIME = RESOURCES / "runtime"
MODELS = RESOURCES / "models"

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("--skip-model-download", action="store_true"); args = parser.parse_args()
    if sys.version_info[:2] != (3, 12): raise SystemExit("Use the project's Python 3.12 environment.")
    RUNTIME.mkdir(parents=True, exist_ok=True); MODELS.mkdir(exist_ok=True)
    archive = WORKSPACE / ".tools/python-3.12.10-embed-amd64.zip"
    if not archive.exists():
        urllib.request.urlretrieve("https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip", archive)
    with zipfile.ZipFile(archive) as z: z.extractall(RUNTIME)
    (RUNTIME / "python312._pth").write_text("python312.zip\n.\nLib/site-packages\nimport site\n", encoding="utf-8")
    site = WORKSPACE / ".venv/Lib/site-packages"
    target = RUNTIME / "Lib/site-packages"
    if target.exists():
        assert target.resolve().is_relative_to(RUNTIME.resolve())
        shutil.rmtree(target)
    # PyTorch wheels include multi-gigabyte static link archives for extension developers.
    # They are never loaded for inference; package DLLs and Python modules, not SDK archives.
    shutil.copytree(site, target, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.lib"))
    shutil.copyfile(ROOT / "separation/worker.py", RUNTIME / "worker.py")
    ffmpeg = next((WORKSPACE / ".tools/ffmpeg").glob("*/bin/ffmpeg.exe"))
    for name in ("ffmpeg.exe", "ffprobe.exe"): shutil.copyfile(ffmpeg.parent / name, RUNTIME / name)
    redist = Path("C:/Program Files/Microsoft Visual Studio")
    candidates = sorted(redist.glob("*/*/VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT"))
    if not candidates: raise SystemExit("Visual C++ x64 redistributable DLLs are missing")
    native = RESOURCES / "native"; native.mkdir(exist_ok=True)
    for name in ["msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "msvcp140_atomic_wait.dll", "msvcp140_codecvt_ids.dll", "vcruntime140.dll", "vcruntime140_1.dll"]:
        shutil.copyfile(candidates[-1] / name, native / name)
    os.environ["PATH"] = str(RUNTIME) + os.pathsep + os.environ.get("PATH", "")
    if not args.skip_model_download:
        from audio_separator.separator import Separator
        separator = Separator(model_file_dir=str(MODELS))
        separator.download_model_and_data("htdemucs.yaml")
    records = []
    for distribution in importlib.metadata.distributions():
        records.append({"name": distribution.metadata["Name"], "version": distribution.version, "license": distribution.metadata.get("License-Expression") or distribution.metadata.get("License"), "homepage": distribution.metadata.get("Home-page")})
    (RESOURCES / "python-packages.json").write_text(json.dumps(records, indent=2), encoding="utf-8")
    licenses = RESOURCES / "licenses"; licenses.mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "THIRD_PARTY_NOTICES.md", licenses / "THIRD_PARTY_NOTICES.md")
    shutil.copyfile(WORKSPACE / ".tools/soundtouch.tar.gz", licenses / "soundtouch-2.3.3-source.tar.gz")
    shutil.copyfile(ROOT / "native/soundtouch_api.cpp", licenses / "soundtouch_api.cpp")
    shutil.copyfile(ROOT / "native/soundtouch_api.h", licenses / "soundtouch_api.h")
    shutil.copyfile(ROOT / "native/vendor/soundtouch/COPYING.TXT", licenses / "SoundTouch-LGPL.txt")
    shutil.copyfile(ffmpeg.parent.parent / "LICENSE", licenses / "FFmpeg-GPL.txt")
    shutil.copyfile(ffmpeg.parent.parent / "README.txt", licenses / "FFmpeg-build-README.txt")
    configuration = subprocess.check_output([str(ffmpeg), "-buildconf"], stderr=subprocess.STDOUT)
    (licenses / "FFmpeg-build-configuration.txt").write_bytes(configuration)
    for url, name in [
        ("https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz", "ffmpeg-9.0.2-source.tar.xz"),
        ("https://raw.githubusercontent.com/facebookresearch/demucs/main/LICENSE", "Demucs-MIT.txt"),
    ]:
        destination = licenses / name
        if not destination.exists(): urllib.request.urlretrieve(url, destination)
    model_records = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in MODELS.iterdir() if p.is_file()}
    (RESOURCES / "model-manifest.json").write_text(json.dumps(model_records, indent=2), encoding="utf-8")
    subprocess.run([str(RUNTIME / "python.exe"), "-B", "-c", "import torch, torchaudio, torchvision, soundfile; from audio_separator.separator import Separator; assert torch.version.cuda is None; print('Embedded CPU runtime ready:', torch.__version__)"], check=True)
    print("Runtime ready:", RUNTIME)

if __name__ == "__main__": main()
