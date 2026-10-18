"""Host correctness check for reused ONNX I/O buffers; not an Android speed benchmark."""
import json
from pathlib import Path
import wave

import numpy as np
import onnxruntime as ort

root = Path(__file__).resolve().parents[1]
options = ort.SessionOptions()
options.intra_op_num_threads = 4
options.inter_op_num_threads = 1
session = ort.InferenceSession(str(root / "tools/model-archive/htdemucs_fp16weights.onnx"),
                              sess_options=options, providers=["CPUExecutionProvider"])
with wave.open(str(root / "app/src/androidTest/assets/reference/input.wav")) as source:
    assert source.getsampwidth() == 2 and source.getnchannels() == 2 and source.getframerate() == 44100
    samples = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").reshape(-1, 2).T.astype(np.float32) / 32768
inputs = np.zeros((1, 2, 343980), dtype=np.float32)
outputs = np.empty((1, 4, 2, 343980), dtype=np.float32)
binding = session.io_binding()
binding.bind_cpu_input("mix", inputs)
binding.bind_output("stems", device_type="cpu", element_type=np.float32, shape=outputs.shape,
                    buffer_ptr=outputs.ctypes.data)
differences = []
for scale in (1.0, 0.5):
    inputs.fill(0)
    inputs[0, :, :samples.shape[1]] = samples * scale
    expected = session.run(["stems"], {"mix": inputs})[0]
    outputs.fill(np.nan)
    session.run_with_iobinding(binding)
    np.testing.assert_array_equal(outputs, expected)
    differences.append(float(np.max(np.abs(outputs - expected))))
report = {"scope": "Windows host Python CPU correctness; not Android/Java or speed evidence",
          "runtime": ort.__version__, "runs": 2, "maximum_differences": differences}
(root / "inference-binding-check-0.3.9.1.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps(report))
