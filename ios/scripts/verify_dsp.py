"""Compare the compiled iOS DSP core with the existing official Torch/Android fixtures."""
import array
import gzip
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
fixture = ROOT / "android/app/src/test/resources/scnet"
actual = pathlib.Path(sys.argv[1])
expected = json.loads((fixture / "forward.json").read_text())
mean, std = map(float, (actual / "normalization.txt").read_text().split())
assert abs(mean - expected["mean"]) <= 1e-6, (mean, expected["mean"])
assert abs(std - expected["std"]) <= 1e-6, (std, expected["std"])
def floats(data):
    result = array.array("f")
    result.frombytes(data)
    if sys.byteorder != "little":
        result.byteswap()
    return result
forward = floats((actual / "forward.f32").read_bytes())
for index, value in zip(expected["indices"], expected["values"]):
    assert abs(forward[index] - value) <= max(2e-4, abs(value) * 2e-5), (index, forward[index], value)
reference = floats(gzip.decompress((fixture / "roundtrip.f32.gz").read_bytes()))
restored = floats((actual / "roundtrip.f32").read_bytes())
assert len(restored) == 4 * len(reference)
maximum = max(abs(restored[stem * len(reference) + i] - value) for stem in range(4) for i, value in enumerate(reference))
assert maximum < 2e-5, maximum
print(json.dumps({"result": "PASS", "spectrum_points": len(expected["indices"]), "inverse_max_delta": maximum,
                  "source": "existing Android official Torch fixtures"}))
