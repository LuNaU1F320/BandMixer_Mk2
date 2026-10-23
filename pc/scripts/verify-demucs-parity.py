#!/usr/bin/env python3
"""
Full Demucs Parity Verification: Installed PyTorch Reference (apply_model) vs ONNX Runtime CPU Adapter.
Note on Pre/Postprocessing: At this gate (Gate B), DSP pre/postprocessing is executed via Python/PyTorch
to isolate and verify the FP32 ONNX neural network core and mathematically validate the decomposition
before native C++ DSP implementation in Gate C.

Covers:
  - Silence input (zeros)
  - Short input (< 7.8s segment)
  - Multi-chunk input (> 7.8s segment, 25% overlap, triangle window)
  - Full-track normalization, explicitly captured random shift offsets,
    chunk padding, center cropping, overlap accumulation, and stem mapping.
"""
import hashlib
import json
import math
from pathlib import Path
import sys
import time
import traceback
from unittest.mock import patch

import numpy as np
import onnx
import onnxruntime as ort
import soundfile as sf
import torch
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
sys.path.insert(0, str(WORKSPACE / ".venv/Lib/site-packages/audio_separator/separator/uvr_lib_v5"))

import demucs.apply
from demucs.apply import apply_model, BagOfModels, TensorChunk, center_trim
from demucs.states import load_model
from demucs.htdemucs import HTDemucs

EXPECTED_TH_HASH = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
MODEL_PATH = ROOT / "src-tauri/resources/models/955717e8-8726e21a.th"
ONNX_PATH = ROOT / "artifacts/htdemucs_core_fp32.onnx"
REPORT_PATH = ROOT / "artifacts/demucs_full_parity_validation.json"

STEMS = ["bass", "drums", "other", "vocals"]

# Predeclared justified tolerances based on FP32 difference across PyTorch ATen vs ORT MLAS
TOLERANCES = {
    "Silence_4s": {
        "max_abs_error": 1e-5,
        "rmse": 1e-6,
        "snr_db": 100.0,
    },
    "Short_3.5s": {
        "max_abs_error": 5e-5,
        "rmse": 1e-5,
        "snr_db": 70.0,
    },
    "MultiChunk_12s": {
        "max_abs_error": 5e-5,
        "rmse": 1e-5,
        "snr_db": 70.0,
    },
}


def stft_and_norm_chunk_py(ht: HTDemucs, chunk_tensor: torch.Tensor):
    """
    Python/PyTorch reference STFT and chunk normalization adapter.
    chunk_tensor: (1, 2, 343980) float32
    Returns: x (1, 4, 2048, 336), xt (1, 2, 343980), z, mean, std, meant, stdt
    """
    z = ht._spec(chunk_tensor)
    mag = ht._magnitude(z)
    mean = mag.mean(dim=(1, 2, 3), keepdim=True)
    std = mag.std(dim=(1, 2, 3), keepdim=True)
    x = (mag - mean) / (1e-5 + std)

    meant = chunk_tensor.mean(dim=(1, 2), keepdim=True)
    stdt = chunk_tensor.std(dim=(1, 2), keepdim=True)
    xt = (chunk_tensor - meant) / (1e-5 + stdt)
    return x, xt, z, mean, std, meant, stdt


def istft_and_recombine_chunk_py(ht: HTDemucs, x_out: torch.Tensor, xt_out: torch.Tensor,
                                 z: torch.Tensor, mean: torch.Tensor, std: torch.Tensor,
                                 meant: torch.Tensor, stdt: torch.Tensor):
    """
    Python/PyTorch reference iSTFT and branch recombination adapter.
    """
    B, S = x_out.shape[:2]
    training_length = int(ht.segment * ht.samplerate)
    x = x_out * std[:, None] + mean[:, None]
    zout = ht._mask(z, x)
    x_wave = ht._ispec(zout, training_length)
    xt_wave = xt_out * stdt[:, None] + meant[:, None]
    out = x_wave + xt_wave
    return out


def run_demucs_installed_reference(model, mix_raw: torch.Tensor, captured_offset: int):
    """
    Runs the ACTUAL installed audio-separator / demucs.apply.apply_model pipeline.
    Captures shift offset via unittest.mock.patch on demucs.apply.random.randint.
    """
    # 1. Full-track reference mean and std normalization (from demucs_separator.py)
    mix = mix_raw.clone()
    ref = mix.mean(0)
    ref_mean = ref.mean()
    ref_std = ref.std()
    if not torch.isfinite(ref_std) or ref_std == 0:
        ref_std = torch.zeros_like(ref_std)
    norm_std = ref_std.clamp_min(torch.finfo(mix.dtype).eps)
    mix.sub_(ref_mean).div_(norm_std)

    # 2. Call installed demucs.apply.apply_model with patched random.randint
    with patch("demucs.apply.random.randint", return_value=captured_offset):
        with torch.no_grad():
            out = apply_model(
                model=model,
                mix=mix[None],
                shifts=1,
                split=True,
                overlap=0.25,
                transition_power=1.0,
                progress=False,
            )[0]

    # 3. Full-track denormalization
    out.mul_(ref_std).add_(ref_mean)

    # 4. Stem mapping: Demucs outputs [drums, bass, other, vocals]; swap drums and bass
    out[[0, 1]] = out[[1, 0]]
    return out


def run_demucs_ort_adapter(ht: HTDemucs, ort_session: ort.InferenceSession,
                           mix_raw: torch.Tensor, captured_offset: int):
    """
    Runs the independent Demucs chunking/overlap pipeline using the ONNX Runtime CPU core.
    (Pre/postprocessing in Python/PyTorch for Gate B numeric parity verification).
    """
    samplerate = ht.samplerate
    segment_len = int(ht.segment * samplerate)
    overlap = 0.25
    stride = int((1.0 - overlap) * segment_len)
    transition_power = 1.0

    # 1. Full-track reference normalization
    mix = mix_raw.clone()
    ref = mix.mean(0)
    ref_mean = ref.mean()
    ref_std = ref.std()
    if not torch.isfinite(ref_std) or ref_std == 0:
        ref_std = torch.zeros_like(ref_std)
    norm_std = ref_std.clamp_min(torch.finfo(mix.dtype).eps)
    mix.sub_(ref_mean).div_(norm_std)

    # 2. Shift trick (shifts=1) with exact captured offset
    batch = 1
    channels, length = mix.shape
    mix_b = mix.unsqueeze(0)

    max_shift = int(0.5 * samplerate)
    padded_mix = TensorChunk(mix_b).padded(length + 2 * max_shift)
    shifted = TensorChunk(padded_mix, captured_offset, length + max_shift - captured_offset)

    # 3. Chunking & Overlap-add
    shifted_len = shifted.length
    out = torch.zeros(batch, len(ht.sources), channels, shifted_len, device=mix.device)
    sum_weight = torch.zeros(shifted_len, device=mix.device)

    weight = torch.cat([
        torch.arange(1, segment_len // 2 + 1, device=mix.device),
        torch.arange(segment_len - segment_len // 2, 0, -1, device=mix.device)
    ])
    weight = (weight / weight.max()) ** transition_power

    offsets = range(0, shifted_len, stride)
    for offset in offsets:
        chunk = TensorChunk(shifted, offset, segment_len)
        padded_chunk = chunk.padded(segment_len)

        # STFT & normalization
        x_norm, xt_norm, z, mean, std, meant, stdt = stft_and_norm_chunk_py(ht, padded_chunk)

        # ONNX Runtime CPU Core inference
        ort_inputs = {
            "spectrogram": x_norm.numpy(),
            "waveform": xt_norm.numpy()
        }
        ort_outs = ort_session.run(None, ort_inputs)
        x_out = torch.from_numpy(ort_outs[0])
        xt_out = torch.from_numpy(ort_outs[1])

        # iSTFT & branch recombination
        chunk_out = istft_and_recombine_chunk_py(ht, x_out, xt_out, z, mean, std, meant, stdt)
        chunk_out = center_trim(chunk_out, chunk.length)
        chunk_len = chunk_out.shape[-1]

        out[..., offset : offset + segment_len] += weight[:chunk_len] * chunk_out
        sum_weight[offset : offset + segment_len] += weight[:chunk_len]

    out /= sum_weight
    # Unshift
    out = out[..., max_shift - captured_offset :]
    out = out[0]  # (4, 2, length)

    # 4. Denormalize
    out.mul_(ref_std).add_(ref_mean)

    # 5. Stem mapping
    out[[0, 1]] = out[[1, 0]]
    return out


def evaluate_testcase(test_name: str, py_out: torch.Tensor, ort_out: torch.Tensor, expected_frames: int):
    # Shape & Frame Count Assertions
    expected_shape = torch.Size([4, 2, expected_frames])
    assert py_out.shape == expected_shape, f"PyTorch output shape mismatch: {py_out.shape} vs {expected_shape}"
    assert ort_out.shape == expected_shape, f"ORT output shape mismatch: {ort_out.shape} vs {expected_shape}"

    # Finite Value Assertions
    assert torch.isfinite(py_out).all(), f"PyTorch output contains non-finite values in {test_name}"
    assert torch.isfinite(ort_out).all(), f"ORT output contains non-finite values in {test_name}"

    diff = (py_out - ort_out).abs()
    max_err = float(diff.max())
    rmse = float(torch.sqrt((diff ** 2).mean()))

    signal_power = float((py_out ** 2).mean())
    noise_power = float(((py_out - ort_out) ** 2).mean())
    if noise_power < 1e-12:
        snr_db = 120.0
    elif signal_power < 1e-12:
        snr_db = 120.0 if max_err < 1e-5 else 0.0
    else:
        snr_db = float(10 * np.log10(signal_power / noise_power))

    tol = TOLERANCES[test_name]
    stem_metrics = {}
    for idx, stem in enumerate(STEMS):
        s_diff = diff[idx]
        s_max = float(s_diff.max())
        s_rmse = float(torch.sqrt((s_diff ** 2).mean()))
        stem_metrics[stem] = {"max_error": s_max, "rmse": s_rmse}

        # Per-stem error assertions
        assert s_max <= tol["max_abs_error"], (
            f"Stem '{stem}' in {test_name} exceeded max_abs_error tolerance: {s_max:.6e} > {tol['max_abs_error']:.6e}"
        )
        assert s_rmse <= tol["rmse"], (
            f"Stem '{stem}' in {test_name} exceeded rmse tolerance: {s_rmse:.6e} > {tol['rmse']:.6e}"
        )

    # SNR Assertion
    assert snr_db >= tol["snr_db"], (
        f"Test {test_name} failed SNR tolerance: {snr_db:.2f} dB < {tol['snr_db']:.2f} dB"
    )

    print(f"\n--- TestCase: {test_name} ---")
    print(f"  Frames: {ort_out.shape[-1]} (Expected: {expected_frames})")
    print(f"  Shape:  {list(ort_out.shape)} (Match: True)")
    print(f"  Max Absolute Error: {max_err:.8e} (Tolerance: <= {tol['max_abs_error']:.2e})")
    print(f"  Overall RMSE:       {rmse:.8e} (Tolerance: <= {tol['rmse']:.2e})")
    print(f"  SNR (dB):           {snr_db:.2f} dB (Tolerance: >= {tol['snr_db']:.2f} dB)")
    print(f"  Finite Check:       PASSED")
    for stem, m in stem_metrics.items():
        print(f"    Stem {stem:7s}: max_err={m['max_error']:.6e}, rmse={m['rmse']:.6e}")

    return {
        "testcase": test_name,
        "frames": expected_frames,
        "shape": list(ort_out.shape),
        "max_abs_error": max_err,
        "rmse": rmse,
        "snr_db": snr_db,
        "all_finite": True,
        "shape_matches": True,
        "tolerances": tol,
        "stems": stem_metrics,
        "status": "PASSED"
    }


def main():
    print("=" * 70)
    print("Gate B: HTDemucs FP32 ONNX Parity Verification (Installed PyTorch Reference)")
    print("=" * 70)

    # Remove any existing validation report so old success cannot linger after failure
    if REPORT_PATH.exists():
        REPORT_PATH.unlink()

    report_data = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "model_path": str(MODEL_PATH),
        "model_sha256": None,
        "onnx_path": str(ONNX_PATH),
        "onnx_size_bytes": None,
        "onnx_sha256": None,
        "testcases": [],
        "status": "IN_PROGRESS"
    }

    try:
        # 1. Assert .th Model Hash
        assert MODEL_PATH.is_file(), f"Model file not found: {MODEL_PATH}"
        th_bytes = MODEL_PATH.read_bytes()
        actual_th_hash = hashlib.sha256(th_bytes).hexdigest()
        assert actual_th_hash == EXPECTED_TH_HASH, (
            f".th hash mismatch! Expected {EXPECTED_TH_HASH}, got {actual_th_hash}"
        )
        report_data["model_sha256"] = actual_th_hash
        print(f"Model .th SHA-256 confirmed: {actual_th_hash}")

        # 2. Check Existing Exported ONNX Model & onnx.checker
        assert ONNX_PATH.is_file(), f"ONNX file not found: {ONNX_PATH}. Run export script first."
        onnx_size = ONNX_PATH.stat().st_size

        onnx_bytes = ONNX_PATH.read_bytes()
        actual_onnx_hash = hashlib.sha256(onnx_bytes).hexdigest()
        expected_onnx = json.loads((ROOT / "separation/native-dependencies.json").read_text())["model"]["sha256"]
        assert actual_onnx_hash == expected_onnx, "ONNX hash differs from the approved export"
        report_data["onnx_size_bytes"] = onnx_size
        report_data["onnx_sha256"] = actual_onnx_hash
        print(f"ONNX Model size: {onnx_size} bytes, SHA-256: {actual_onnx_hash}")

        print("Running onnx.checker.check_model...")
        onnx_proto = onnx.load(str(ONNX_PATH))
        onnx.checker.check_model(onnx_proto)
        print("onnx.checker.check_model PASSED!")

        # 3. Load Model and Session
        loaded = load_model(MODEL_PATH)
        ht = loaded.models[0] if isinstance(loaded, BagOfModels) else loaded
        ht.eval()

        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = 4
        ort_session = ort.InferenceSession(str(ONNX_PATH), sess_opts, providers=["CPUExecutionProvider"])

        # 4. Test Case 1: Silence (4.0s / 176400 samples)
        print("\n[1/3] Running TestCase: Silence (4.0s / 176400 frames)...")
        silence_frames = 44100 * 4
        silence_input = torch.zeros(2, silence_frames, dtype=torch.float32)
        offset_1 = 0
        py_silence = run_demucs_installed_reference(loaded, silence_input, offset_1)
        ort_silence = run_demucs_ort_adapter(ht, ort_session, silence_input, offset_1)
        r1 = evaluate_testcase("Silence_4s", py_silence, ort_silence, silence_frames)
        report_data["testcases"].append(r1)

        # 5. Test Case 2: Short Audio (< 7.8s: 3.5s = 154350 samples)
        print("\n[2/3] Running TestCase: Short Audio (3.5s / 154350 frames)...")
        short_frames = 154350
        t2 = np.arange(short_frames) / 44100.0
        synth_short = 0.1 * np.sin(2 * np.pi * 440 * t2) + 0.05 * np.sin(2 * np.pi * 880 * t2)
        short_input = torch.tensor(np.stack([synth_short, synth_short]), dtype=torch.float32)
        offset_2 = 12345  # Fixed captured shift offset
        py_short = run_demucs_installed_reference(loaded, short_input, offset_2)
        ort_short = run_demucs_ort_adapter(ht, ort_session, short_input, offset_2)
        r2 = evaluate_testcase("Short_3.5s", py_short, ort_short, short_frames)
        report_data["testcases"].append(r2)

        # 6. Test Case 3: Multi-Chunk Audio (> 7.8s: 12.0s = 529200 samples)
        print("\n[3/3] Running TestCase: Multi-Chunk Audio (12.0s / 529200 frames)...")
        multi_frames = 529200
        t3 = np.arange(multi_frames) / 44100.0
        synth_multi = (0.08 * np.sin(2 * np.pi * 220 * t3) +
                       0.06 * np.sin(2 * np.pi * 440 * t3) +
                       0.04 * np.sin(2 * np.pi * (660 * t3 + 10 * t3 * t3)))
        synth_multi += np.where(np.mod(t3, 0.5) < 0.025, 0.05 * np.sin(2 * np.pi * 80 * t3) * np.exp(-np.mod(t3, 0.5) * 60), 0)
        multi_input = torch.tensor(np.stack([synth_multi, synth_multi]), dtype=torch.float32)
        offset_3 = 7890   # Fixed captured shift offset
        py_multi = run_demucs_installed_reference(loaded, multi_input, offset_3)
        ort_multi = run_demucs_ort_adapter(ht, ort_session, multi_input, offset_3)
        r3 = evaluate_testcase("MultiChunk_12s", py_multi, ort_multi, multi_frames)
        report_data["testcases"].append(r3)

        report_data["status"] = "PASSED"
        REPORT_PATH.write_text(json.dumps(report_data, indent=2), encoding="utf-8")
        print("\n" + "=" * 70)
        print("ALL TESTS PASSED WITH RIGOROUS PER-STEM TOLERANCES!")
        print(f"Validation report successfully written to: {REPORT_PATH}")
        print("=" * 70)

    except Exception as e:
        print(f"\n[ERROR] Parity verification FAILED with {type(e).__name__}: {e}")
        traceback.print_exc()
        report_data["status"] = "FAILED"
        report_data["error"] = {
            "type": type(e).__name__,
            "message": str(e),
            "traceback": traceback.format_exc()
        }
        REPORT_PATH.write_text(json.dumps(report_data, indent=2), encoding="utf-8")
        sys.exit(1)


if __name__ == "__main__":
    main()
