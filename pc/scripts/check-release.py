from pathlib import Path
import hashlib
import json
import subprocess

ROOT = Path(__file__).resolve().parents[1]
RESOURCES = ROOT / "src-tauri/resources"
subprocess.run(["node", str(ROOT / "scripts/check-patch-notes.mjs")], check=True)
runtime = RESOURCES / "runtime"
required = [runtime / name for name in ["python.exe", "python312.dll", "python312.zip", "python312._pth", "worker.py", "ffmpeg.exe", "ffprobe.exe", "LICENSE.txt"]]
required += [RESOURCES / "model-manifest.json", RESOURCES / "python-packages.json", RESOURCES / "licenses/THIRD_PARTY_NOTICES.md", RESOURCES / "licenses/SoundTouch-LGPL.txt", RESOURCES / "licenses/soundtouch-2.3.3-source.tar.gz"]
required += [RESOURCES / "native" / name for name in ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]]
required += [RESOURCES / "licenses/ffmpeg-9.0.2-source.tar.xz", RESOURCES / "licenses/FFmpeg-GPL.txt", RESOURCES / "licenses/Demucs-MIT.txt"]
missing = [str(p) for p in required if not p.is_file()]
if missing: raise SystemExit("Offline package missing files:\n" + "\n".join(missing))
if any(runtime.rglob("*.lib")): raise SystemExit("Developer static archives must not be included in the inference runtime")
manifest = json.loads((RESOURCES / "model-manifest.json").read_text(encoding="utf-8"))
if "htdemucs.yaml" not in manifest or not any(name.endswith(".th") for name in manifest): raise SystemExit("Demucs model cache is incomplete")
for name, digest in manifest.items():
    if hashlib.sha256((RESOURCES / "models" / name).read_bytes()).hexdigest() != digest: raise SystemExit(f"Model checksum mismatch: {name}")
if (runtime / "worker.py").read_bytes() != (ROOT / "separation/worker.py").read_bytes(): raise SystemExit("Worker is stale; rerun prepare-runtime.py")
subprocess.run([str(runtime / "python.exe"), "-B", "-c", "import torch, torchaudio, torchvision; from audio_separator.separator import Separator; assert torch.version.cuda is None; print('CPU runtime imports passed')"], check=True)
print("Offline package resource gate passed")
