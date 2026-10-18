"""SCNet ORT 1.17.1 reference, host timing comparison, and explicit test-fixture generation."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import sys
import time
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools/ort117"))
import numpy as np
import onnxruntime as ort
import torch

torch.set_num_threads(4)
N = 343980
ROWS = [3, 0, 1, 2]
NAMES = ["vocals", "drums", "bass", "other"]


def forward(audio):
    waveform = torch.from_numpy(audio)
    padding = 1024 - waveform.shape[-1] % 1024
    if (waveform.shape[-1] + padding) // 1024 % 2 == 0:
        padding += 1024
    waveform = torch.nn.functional.pad(waveform, (0, padding))
    spec = torch.stft(waveform.reshape(-1, waveform.shape[-1]), n_fft=4096, hop_length=1024,
                      window=torch.ones(4096), center=True, normalized=True, return_complex=True)
    spec = torch.view_as_real(spec).permute(0, 3, 1, 2).reshape(1, 4, 2049, 338)
    mean, std = spec.mean(), spec.std()
    return ((spec - mean) / (1e-5 + std)).numpy(), mean, std, padding


def inverse(spec, mean, std, padding):
    value = torch.from_numpy(spec) * std + mean
    value = value.reshape(-1, 2, 2049, 338).permute(0, 2, 3, 1).contiguous()
    value = torch.view_as_complex(value)
    waveform = torch.istft(value, n_fft=4096, hop_length=1024, window=torch.ones(4096),
                           center=True, normalized=True)
    return waveform.reshape(1, 4, 2, -1)[..., :-padding].numpy()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path)
    parser.add_argument("--write-fixtures", action="store_true")
    args = parser.parse_args()
    source = args.input or ROOT / "app/src/androidTest/assets/reference/input.wav"
    with wave.open(str(source)) as stream:
        assert stream.getframerate() == 44100 and stream.getnchannels() == 2 and stream.getsampwidth() == 2
        pcm = stream.readframes(stream.getnframes())
    samples = np.frombuffer(pcm, dtype="<i2").reshape(-1, 2).T.astype(np.float32) / 32768
    audio = np.zeros((1, 2, N), np.float32)
    frames = min(samples.shape[1], N)
    audio[0, :, :frames] = samples[:, :frames]
    contract = json.loads((ROOT / "app/src/main/assets/models/model.json").read_text())
    model = ROOT / "app/src/main/assets/models" / contract["file"]
    assert hashlib.sha256(model.read_bytes()).hexdigest() == contract["sha256"]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    options.inter_op_num_threads = 1
    start = time.perf_counter()
    session = ort.InferenceSession(str(model), options, providers=["CPUExecutionProvider"])
    load_seconds = time.perf_counter() - start
    spectrum, mean, std, padding = forward(audio)
    assert list(spectrum.shape) == contract["inputShape"]
    prediction = session.run(["stems_spec"], {"mix_spec": spectrum})[0]
    assert list(prediction.shape) == contract["outputShape"] and np.isfinite(prediction).all()
    reference = inverse(prediction, mean, std, padding)
    assert reference.shape == (1, 4, 2, N) and np.isfinite(reference).all()
    assert len({hashlib.sha256(stem.tobytes()).digest() for stem in reference[0]}) == 4
    duplicated = np.tile(spectrum[:, None], (1, 4, 1, 1, 1))
    roundtrip = inverse(duplicated, mean, std, padding)[0, 0]

    if args.write_fixtures:
        fixtures = ROOT / "app/src/test/resources/scnet"
        fixtures.mkdir(parents=True, exist_ok=True)
        (fixtures / "input.pcm").write_bytes(pcm[:frames * 4])
        flat = spectrum.ravel()
        indices = sorted(set(np.linspace(0, flat.size - 1, 256, dtype=int).tolist() +
                             np.argpartition(np.abs(flat), -32)[-32:].tolist()))
        expected = {"mean": mean.item(), "std": std.item(), "indices": indices,
                    "values": [float(flat[i]) for i in indices]}
        (fixtures / "forward.json").write_text(json.dumps(expected), encoding="utf-8")
        with gzip.open(fixtures / "roundtrip.f32.gz", "wb") as output:
            output.write(roundtrip.astype("<f4").tobytes())
        target = ROOT / "app/src/androidTest/assets/reference"
        for stem, row in zip(NAMES, ROWS):
            old = target / f"{stem}.pcm"
            archived = ROOT / "tools/model-archive" / f"htdemucs-{stem}.pcm"
            if old.exists() and not archived.exists():
                shutil.copy2(old, archived)
            value = np.clip(reference[0, row, :, :frames] * 32768, -32768, 32767).astype("<i2")
            old.write_bytes(value.T.tobytes())

    legacy = ROOT / "tools/model-archive/htdemucs_fp16weights.onnx"
    legacy_session = ort.InferenceSession(str(legacy), options, providers=["CPUExecutionProvider"]) if legacy.exists() else None
    legacy_times, scnet_times = [], []
    for _ in range(3):
        if legacy_session:
            start = time.perf_counter()
            legacy_session.run(["stems"], {"mix": audio})
            legacy_times.append(time.perf_counter() - start)
        start = time.perf_counter()
        normalized, chunk_mean, chunk_std, chunk_padding = forward(audio)
        value = session.run(["stems_spec"], {"mix_spec": normalized})[0]
        inverse(value, chunk_mean, chunk_std, chunk_padding)
        scnet_times.append(time.perf_counter() - start)
    report = {"scope": "Windows CPU 4-thread host; not Android speed or listening evidence",
              "runtime": ort.__version__, "modelSha256": contract["sha256"],
              "loadSeconds": load_seconds, "legacyChunkSeconds": legacy_times,
              "scnetChunkSecondsIncludingStft": scnet_times,
              "measuredHostSpeedRatio": float(np.median(legacy_times[1:]) / np.median(scnet_times[1:])) if legacy_times else None,
              "referenceInputFrames": frames, "outputSourcesDistinct": True}
    (ROOT / "scnet-host-validation.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
