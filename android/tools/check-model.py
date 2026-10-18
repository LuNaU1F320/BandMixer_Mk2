"""Host reference check and Android reference fixtures. Does not claim device execution."""
import hashlib
import argparse
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
metadata = json.loads((ROOT / "app/src/main/assets/models/model.json").read_text())
if metadata.get("family") == "scnet":
    raise SystemExit(subprocess.call([sys.executable, str(ROOT / "tools/check-scnet.py"), *sys.argv[1:]]))
MODEL = ROOT / "app/src/main/assets/models" / metadata["file"]
spec = importlib.util.spec_from_file_location("reference_infer", ROOT / "tools/reference_infer.py")
reference = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reference)

metadata = json.loads((MODEL.parent / "model.json").read_text())
assert hashlib.sha256(MODEL.read_bytes()).hexdigest() == metadata["sha256"]
parser = argparse.ArgumentParser()
parser.add_argument("--input", type=Path, help="Optional 44.1kHz stereo WAV; otherwise generate a deterministic fixture")
args = parser.parse_args()
if args.input:
    audio, rate = sf.read(args.input, dtype="float32", always_2d=True)
else:
    t = np.arange(round(8.1 * 44100), dtype=np.float32) / 44100
    audio = np.stack([0.1*np.sin(2*np.pi*220*t) + 0.1*np.sin(2*np.pi*1700*t),
                      0.12*np.sin(2*np.pi*330*t) + 0.08*np.sin(2*np.pi*3100*t)], axis=1)
    rate = 44100
assert rate == 44100
audio = audio.T
expected = reference.separate(audio, rate, model_path=MODEL)
session = ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])
n = 343980
stride = n * 3 // 4
rows = [3, 0, 1, 2]
names = ["vocals", "drums", "bass", "other"]
positions = np.arange(n)
window = np.minimum(1, np.minimum((positions + 1) / (n - stride), (n - positions) / (n - stride))).astype(np.float32)
sums = np.zeros((4, 2, n), dtype=np.float32)
weights = np.zeros(n, dtype=np.float32)
chunks = []
for offset in range(0, audio.shape[1], stride):
    length = min(n, audio.shape[1] - offset)
    tensor = np.zeros((1, 2, n), dtype=np.float32)
    tensor[0, :, :length] = audio[:, offset:offset + length]
    output = session.run(["stems"], {"mix": tensor})[0]
    assert output.shape == (1, 4, 2, n) and np.isfinite(output).all()
    sums[:, :, :length] += output[0, rows, :, :length] * window[:length]
    weights[:length] += window[:length]
    count = min(stride, length)
    chunks.append(sums[:, :, :count] / weights[:count])
    sums[:, :, :n-count] = sums[:, :, count:]
    sums[:, :, n-count:] = 0
    weights[:n-count] = weights[count:]
    weights[n-count:] = 0
actual = np.concatenate(chunks, axis=2)
differences = {}
for index, name in enumerate(names):
    # Intentional positive endpoint window preserves sample zero; original reference zeros it.
    delta = float(np.max(np.abs(actual[index, :, 1:] - expected[name][:, 1:])))
    differences[name] = delta
    assert delta < 1e-3, (name, delta)
assert len({hashlib.sha256(stem.tobytes()).hexdigest() for stem in actual}) == 4
report = {"runtime": ort.__version__, "input": str(args.input) if args.input else "generated stereo tones",
          "frames": audio.shape[1], "chunks": len(chunks),
          "finite": True, "reference_max_abs_error": differences,
          "note": "Host numpy port vs upstream reference; Android device execution pending"}
(ROOT / "model-verification.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))

# A deterministic generated fixture avoids putting a downloaded video into source assets.
fixtures = ROOT / "app/src/androidTest/assets/reference"
fixtures.mkdir(parents=True, exist_ok=True)
t = np.arange(44100, dtype=np.float32) / 44100
mix = np.stack([0.1*np.sin(2*np.pi*220*t) + 0.1*np.sin(2*np.pi*1700*t),
                0.12*np.sin(2*np.pi*330*t) + 0.08*np.sin(2*np.pi*3100*t)])
sf.write(fixtures / "input.wav", mix.T, 44100, subtype="PCM_16")
mix, rate = sf.read(fixtures / "input.wav", dtype="float32", always_2d=True)
results = reference.separate(mix.T, rate, model_path=MODEL)
for name, data in results.items():
    quantized = np.clip(data * 32768, -32768, 32767).astype("<i2")
    (fixtures / f"{name}.pcm").write_bytes(quantized.T.tobytes())
print("Wrote generated Android reference fixtures")
