"""Exercise real process interruption, PCM rollback and SCNet overlap recovery on a host."""
import argparse
import json
import shutil
from pathlib import Path
import subprocess
import uuid

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("executable", type=Path)
args = parser.parse_args()
directory = ROOT / "ios/build/native-tests" / ("checkpoint-" + uuid.uuid4().hex)
directory.mkdir(parents=True)
contract = json.loads((ROOT / "android/app/src/main/assets/models/model.json").read_text())
model = ROOT / "android/app/src/main/assets/models" / contract["file"]
stride = 343980 * 9 // 10
total = stride * 3 + 567
fixture = np.fromfile(ROOT / "android/app/src/test/resources/scnet/input.pcm", dtype="<i2")
source = directory / "source.pcm"
np.resize(fixture, total * 2).astype("<i2").tofile(source)


def run(name, cache, mode="normal", ram=3):
    result = subprocess.run([str(args.executable.resolve()), str(model), str(source), str(directory / name),
                             str(directory / cache), mode, str(ram)], check=False)
    assert result.returncode == (33 if mode == "crash" else 0), (mode, result.returncode)


run("baseline", "baseline-cache")
run("resumed", "resume-cache", "crash")
checkpoint = directory / "resume-cache"
version, frames, offset = map(int, (checkpoint / "progress").read_text().split())
assert version == 1 and frames == total and offset == stride * 2
# Simulate a write to one stem that never reached the next commit marker.
with (checkpoint / "0.pcm").open("ab") as file:
    file.write(b"uncommitted tail")
# Missing, corrupt and mismatched tail files must retain the compatible replay path.
for kind in ("missing", "corrupt", "stale"):
    alternate = directory / (kind + "-cache")
    shutil.copytree(checkpoint, alternate)
    tail = alternate / "overlap"
    if kind == "missing":
        tail.unlink()
    else:
        data = bytearray(tail.read_bytes())
        data[32 if kind == "corrupt" else 16] ^= 1
        tail.write_bytes(data)
    run(kind, kind + "-cache", "replay-three")
    for index in range(4):
        assert (directory / "baseline-cache" / f"{index}.pcm").read_bytes() == (alternate / f"{index}.pcm").read_bytes()
run("resumed", "resume-cache", "resume-two")
for index in range(4):
    assert (directory / "baseline-cache" / f"{index}.pcm").read_bytes() == (checkpoint / f"{index}.pcm").read_bytes()
run("encode-only", "resume-cache", "encode-only")
for stem in ("vocals", "drums", "bass", "other"):
    assert (directory / "baseline" / f"{stem}.flac").read_bytes() == (directory / "encode-only" / f"{stem}.flac").read_bytes()
run("performance", "performance-cache", ram=6)
deltas = []
for index in range(4):
    old = np.fromfile(directory / "baseline-cache" / f"{index}.pcm", dtype="<i2").astype(np.int32)
    new = np.fromfile(directory / "performance-cache" / f"{index}.pcm", dtype="<i2").astype(np.int32)
    assert old.size == new.size == total * 2
    delta = int(np.max(np.abs(new - old))); assert delta <= 2
    deltas.append(delta)
print(json.dumps({"result": "PASS", "scope": "host real SCNet; not iOS process-kill or background proof",
    "frames": total, "committed_at_interruption": offset, "resume_pcm": "byte-identical; only remaining chunks inferred",
    "legacy_corrupt_stale_overlap": "byte-identical via one-chunk replay",
    "completed_checkpoint": "encode-only FLAC byte-identical", "profile_pcm_max_deltas": deltas,
    "directory": str(directory)}))
