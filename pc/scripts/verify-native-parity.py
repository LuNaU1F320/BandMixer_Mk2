#!/usr/bin/env python3
"""
Full Native Demucs C++ Engine Parity Verification.
Compares actual demucs_separate_planar_f32 (C ABI via ctypes) against installed PyTorch reference (apply_model).

Test Cases:
  1. Silence (4.0s, zeros)
  2. Short (3.5s < 7.8s segment)
  3. Multi-chunk True Stereo (12.0s > 7.8s segment, distinct L/R and boundary impulses)
  4. Extreme shift offset: 0
  5. Extreme shift offset: 22050 (Demucs max_shift)
  6. Cancellation: Pre-computation cancellation
  7. Cancellation: Mid-inference active cancellation
"""
import ctypes
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time
import traceback
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
sys.path.insert(0, str(WORKSPACE / ".venv/Lib/site-packages/audio_separator/separator/uvr_lib_v5"))

import demucs.apply
from demucs.apply import apply_model, BagOfModels
from demucs.states import load_model
from demucs.htdemucs import HTDemucs

EXPECTED_TH_HASH = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
MODEL_PATH = ROOT / "src-tauri/resources/models/955717e8-8726e21a.th"
ONNX_PATH = ROOT / "artifacts/htdemucs_core_fp32.onnx"
DLL_PATH = ROOT / "artifacts/demucs_engine.dll"
REPORT_PATH = ROOT / "artifacts/demucs_native_parity_validation.json"

STEMS = ["bass", "drums", "other", "vocals"]

TOLERANCES = {
    "Silence_4s": {
        "max_abs_error": 1e-5,
        "rmse": 1e-6,
        "min_snr_db": 100.0,
    },
    "Short_3.5s": {
        "max_abs_error": 5e-4,
        "rmse": 5e-5,
        "min_snr_db": 70.0,
    },
    "MultiChunk_Stereo_12s": {
        "max_abs_error": 5e-4,
        "rmse": 5e-5,
        "min_snr_db": 70.0,
    },
    "Extreme_Shift_0": {
        "max_abs_error": 5e-4,
        "rmse": 5e-5,
        "min_snr_db": 70.0,
    },
    "Extreme_Shift_22050": {
        "max_abs_error": 5e-4,
        "rmse": 5e-5,
        "min_snr_db": 70.0,
    },
}


class DemucsSeparationOptions(ctypes.Structure):
    _fields_ = [
        ("shifts", ctypes.c_int32),
        ("overlap", ctypes.c_float),
        ("fixed_shift_offset", ctypes.c_int32),
        ("num_threads", ctypes.c_int32),
    ]


PROGRESS_CB_TYPE = ctypes.CFUNCTYPE(None, ctypes.c_float, ctypes.c_char_p, ctypes.c_void_p)
CANCEL_CB_TYPE = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_void_p)


def load_native_engine():
    if not DLL_PATH.exists():
        raise FileNotFoundError(f"Native DLL missing: {DLL_PATH}")
    # Keep the loader directory handle alive for this process.
    global _dll_directory
    _dll_directory = os.add_dll_directory(str(DLL_PATH.parent))

    lib = ctypes.CDLL(str(DLL_PATH))
    func = lib.demucs_separate_planar_f32
    func.argtypes = [
        ctypes.c_wchar_p,                      # model_path
        ctypes.POINTER(ctypes.c_float),         # in_l
        ctypes.POINTER(ctypes.c_float),         # in_r
        ctypes.c_size_t,                        # num_frames
        ctypes.POINTER(ctypes.c_float),         # out_bass_l
        ctypes.POINTER(ctypes.c_float),         # out_bass_r
        ctypes.POINTER(ctypes.c_float),         # out_drums_l
        ctypes.POINTER(ctypes.c_float),         # out_drums_r
        ctypes.POINTER(ctypes.c_float),         # out_other_l
        ctypes.POINTER(ctypes.c_float),         # out_other_r
        ctypes.POINTER(ctypes.c_float),         # out_vocals_l
        ctypes.POINTER(ctypes.c_float),         # out_vocals_r
        ctypes.POINTER(DemucsSeparationOptions), # options
        PROGRESS_CB_TYPE,                       # progress_cb
        ctypes.c_void_p,                        # progress_user_data
        CANCEL_CB_TYPE,                         # cancel_cb
        ctypes.c_void_p,                        # cancel_user_data
        ctypes.c_char_p,                        # err_buf
        ctypes.c_size_t                         # err_buf_size
    ]
    func.restype = ctypes.c_int
    return func


def run_pytorch_reference(model: HTDemucs, mix_raw: torch.Tensor, shift_offset: int) -> torch.Tensor:
    """Runs installed PyTorch demucs.apply.apply_model with captured shift_offset."""
    mix = mix_raw.clone()
    ref = mix.mean(0)
    ref_mean = ref.mean()
    ref_std = ref.std()
    norm_std = ref_std.clamp_min(torch.finfo(mix.dtype).eps)
    mix.sub_(ref_mean).div_(norm_std)
    mix_b = mix.unsqueeze(0)

    with patch("random.randint", return_value=shift_offset):
        out = apply_model(
            model,
            mix_b,
            shifts=1,
            split=True,
            overlap=0.25,
            transition_power=1.0,
            device="cpu",
            progress=False
        )

    # Denormalize
    out.mul_(ref_std).add_(ref_mean)
    # Stem mapping: Demucs internal [drums(0), bass(1), other(2), vocals(3)] -> [bass, drums, other, vocals]
    out = out[0]  # (4, 2, num_frames)
    out[[0, 1]] = out[[1, 0]]
    return out


def run_native_separation(
    native_func,
    onnx_path: str,
    mix_raw: torch.Tensor,
    shift_offset: int,
    num_threads: int = 4,
    cancel_cb = None,
    progress_cb = None
):
    """Invokes native demucs_separate_planar_f32."""
    num_frames = mix_raw.shape[-1]
    in_l = np.ascontiguousarray(mix_raw[0].numpy(), dtype=np.float32)
    in_r = np.ascontiguousarray(mix_raw[1].numpy(), dtype=np.float32)

    out_bass_l = np.zeros(num_frames, dtype=np.float32)
    out_bass_r = np.zeros(num_frames, dtype=np.float32)
    out_drums_l = np.zeros(num_frames, dtype=np.float32)
    out_drums_r = np.zeros(num_frames, dtype=np.float32)
    out_other_l = np.zeros(num_frames, dtype=np.float32)
    out_other_r = np.zeros(num_frames, dtype=np.float32)
    out_vocals_l = np.zeros(num_frames, dtype=np.float32)
    out_vocals_r = np.zeros(num_frames, dtype=np.float32)

    opts = DemucsSeparationOptions(
        shifts=1,
        overlap=0.25,
        fixed_shift_offset=shift_offset,
        num_threads=num_threads,
    )

    err_buf = ctypes.create_string_buffer(1024)

    prog_fn = PROGRESS_CB_TYPE(progress_cb) if progress_cb else ctypes.cast(None, PROGRESS_CB_TYPE)
    canc_fn = CANCEL_CB_TYPE(cancel_cb) if cancel_cb else ctypes.cast(None, CANCEL_CB_TYPE)

    ret = native_func(
        onnx_path,
        in_l.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        in_r.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        ctypes.c_size_t(num_frames),
        out_bass_l.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_bass_r.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_drums_l.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_drums_r.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_other_l.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_other_r.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_vocals_l.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        out_vocals_r.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        ctypes.byref(opts),
        prog_fn,
        None,
        canc_fn,
        None,
        err_buf,
        ctypes.c_size_t(1024),
    )

    if ret != 0:
        return ret, err_buf.value.decode("utf-8", errors="replace"), None

    # Stack into (4, 2, num_frames)
    out = np.stack([
        np.stack([out_bass_l, out_bass_r]),
        np.stack([out_drums_l, out_drums_r]),
        np.stack([out_other_l, out_other_r]),
        np.stack([out_vocals_l, out_vocals_r]),
    ], axis=0)
    return 0, "", torch.from_numpy(out)


def create_test_signals():
    sr = 44100
    signals = {}

    # 1. Silence (4.0s)
    signals["Silence_4s"] = {
        "mix": torch.zeros(2, int(4.0 * sr), dtype=torch.float32),
        "shift_offset": 12345,
    }

    # 2. Short (3.5s < 7.8s segment)
    t_short = torch.linspace(0, 3.5, int(3.5 * sr), dtype=torch.float32)
    sig_l = 0.5 * torch.sin(2 * math.pi * 220.0 * t_short) + 0.2 * torch.sin(2 * math.pi * 880.0 * t_short)
    sig_r = 0.4 * torch.sin(2 * math.pi * 330.0 * t_short) + 0.3 * torch.sin(2 * math.pi * 1320.0 * t_short)
    signals["Short_3.5s"] = {
        "mix": torch.stack([sig_l, sig_r]),
        "shift_offset": 12345,
    }

    # 3. Multi-chunk True Stereo (12.0s > 7.8s segment, distinct L/R and boundary transients)
    t_multi = torch.linspace(0, 12.0, int(12.0 * sr), dtype=torch.float32)
    sig12_l = 0.35 * torch.sin(2 * math.pi * 110.0 * t_multi) + 0.25 * torch.sin(2 * math.pi * 440.0 * t_multi)
    sig12_r = 0.40 * torch.sin(2 * math.pi * 261.63 * t_multi) + 0.20 * torch.sin(2 * math.pi * 659.25 * t_multi)
    # Inject boundary transients around chunk stride 257985 and segment 343980
    for burst_center in [257985, 343980, 515970]:
        burst = torch.exp(-((torch.arange(4096, dtype=torch.float32) - 2048) ** 2) / (2 * (500 ** 2)))
        sig12_l[burst_center : burst_center + 4096] += 0.4 * burst
        sig12_r[burst_center : burst_center + 4096] -= 0.4 * burst
    signals["MultiChunk_Stereo_12s"] = {
        "mix": torch.stack([sig12_l, sig12_r]),
        "shift_offset": 12345,
    }

    # 4. Extreme Shift Offset: 0 on 8.5s stereo
    t_ext = torch.linspace(0, 8.5, int(8.5 * sr), dtype=torch.float32)
    sig_ext_l = 0.4 * torch.sin(2 * math.pi * 180.0 * t_ext)
    sig_ext_r = 0.4 * torch.sin(2 * math.pi * 360.0 * t_ext)
    signals["Extreme_Shift_0"] = {
        "mix": torch.stack([sig_ext_l, sig_ext_r]),
        "shift_offset": 0,
    }

    # 5. Extreme Shift Offset: 22050 on 8.5s stereo
    signals["Extreme_Shift_22050"] = {
        "mix": torch.stack([sig_ext_l, sig_ext_r]),
        "shift_offset": 22050,
    }

    return signals


def evaluate_parity(name: str, py_out: torch.Tensor, native_out: torch.Tensor, expected_frames: int):
    expected_shape = torch.Size([4, 2, expected_frames])
    assert py_out.shape == expected_shape, f"PyTorch output shape mismatch: {py_out.shape} vs {expected_shape}"
    assert native_out.shape == expected_shape, f"Native output shape mismatch: {native_out.shape} vs {expected_shape}"

    assert torch.isfinite(py_out).all(), f"PyTorch output contains non-finite values in {name}"
    assert torch.isfinite(native_out).all(), f"Native output contains non-finite values in {name}"

    diff = (py_out - native_out).abs()
    overall_max = float(diff.max())
    overall_rmse = float(torch.sqrt((diff ** 2).mean()))

    signal_power = float((py_out ** 2).mean())
    noise_power = float(((py_out - native_out) ** 2).mean())
    if noise_power <= 0.0:
        snr_db = 120.0
    elif signal_power <= 0.0:
        snr_db = 120.0 if overall_max < 1e-5 else 0.0
    else:
        snr_db = float(10 * np.log10(signal_power / noise_power))
        if snr_db > 120.0:
            snr_db = 120.0

    print(f"  Overall Max Error: {overall_max:.6e}, RMSE: {overall_rmse:.6e}, SNR: {snr_db:.2f} dB")
    tol = TOLERANCES[name]
    stem_metrics = {}
    for idx, stem in enumerate(STEMS):
        s_diff = diff[idx]
        s_max = float(s_diff.max())
        s_rmse = float(torch.sqrt((s_diff ** 2).mean()))
        stem_metrics[stem] = {"max_error": s_max, "rmse": s_rmse}
        print(f"    - {stem:7s}: max_err={s_max:.6e}, rmse={s_rmse:.6e}")

        assert s_max <= tol["max_abs_error"], (
            f"Stem '{stem}' in {name} exceeded max_abs_error tolerance: {s_max:.6e} > {tol['max_abs_error']:.6e}"
        )
        assert s_rmse <= tol["rmse"], (
            f"Stem '{stem}' in {name} exceeded rmse tolerance: {s_rmse:.6e} > {tol['rmse']:.6e}"
        )

    assert snr_db >= tol["min_snr_db"], (
        f"Overall SNR in {name} fell below threshold: {snr_db:.2f} dB < {tol['min_snr_db']:.2f} dB"
    )

    return {
        "status": "passed",
        "frames": expected_frames,
        "overall_max_abs_error": overall_max,
        "overall_rmse": overall_rmse,
        "overall_snr_db": snr_db,
        "stem_metrics": stem_metrics,
    }


def main():
    torch.set_num_threads(4)
    print("=" * 70)
    print("Demucs Native C++ Engine Parity & Verification Gate C")
    print("=" * 70)

    # 1. Integrity check
    actual_th_hash = hashlib.sha256(MODEL_PATH.read_bytes()).hexdigest()
    assert actual_th_hash == EXPECTED_TH_HASH, f"Model hash mismatch: {actual_th_hash}"
    print(f"Verified Model Hash: {actual_th_hash}")
    expected_onnx = json.loads((ROOT / "separation/native-dependencies.json").read_text())["model"]["sha256"]
    assert hashlib.sha256(ONNX_PATH.read_bytes()).hexdigest() == expected_onnx, "ONNX hash differs from approved export"

    # 2. Load PyTorch model
    print(f"Loading PyTorch HTDemucs model from {MODEL_PATH}...")
    bag = load_model(MODEL_PATH)
    if isinstance(bag, BagOfModels):
        model = bag.models[0]
    else:
        model = bag
    model.eval()

    # 3. Load Native Engine DLL
    print(f"Loading native DLL from {DLL_PATH}...")
    native_func = load_native_engine()
    print("Native DLL loaded successfully.")

    # 4. Run Parity Tests
    signals = create_test_signals()
    case_results = {}

    for name, test_data in signals.items():
        mix = test_data["mix"]
        shift_offset = test_data["shift_offset"]
        frames = mix.shape[-1]
        print(f"\n--- Running Test Case: {name} (frames={frames}, shift_offset={shift_offset}) ---")

        t0 = time.perf_counter()
        py_out = run_pytorch_reference(model, mix, shift_offset)
        t_py = time.perf_counter() - t0

        t0 = time.perf_counter()
        ret, err, native_out = run_native_separation(native_func, str(ONNX_PATH), mix, shift_offset)
        t_nat = time.perf_counter() - t0

        assert ret == 0, f"Native separation returned error code {ret}: {err}"

        result = evaluate_parity(name, py_out, native_out, frames)
        result["py_elapsed_sec"] = t_py
        result["native_elapsed_sec"] = t_nat
        case_results[name] = result

        print(f"  PyTorch Time: {t_py:.2f}s, Native Time: {t_nat:.2f}s")
        print(f"  Max Error: {result['overall_max_abs_error']:.6e}, RMSE: {result['overall_rmse']:.6e}, SNR: {result['overall_snr_db']:.2f} dB")
        for stem in STEMS:
            sm = result["stem_metrics"][stem]
            print(f"    - {stem:7s}: max_err={sm['max_error']:.6e}, rmse={sm['rmse']:.6e}")

    # 5. Cancellation Tests
    print("\n--- Running Cancellation Tests ---")

    # 5a. Pre-computation cancellation
    def cancel_always(user_data):
        return 1

    mix_short = signals["Short_3.5s"]["mix"]
    ret_pre, err_pre, _ = run_native_separation(
        native_func, str(ONNX_PATH), mix_short, 0, cancel_cb=cancel_always
    )
    print(f"Pre-computation cancel returned code: {ret_pre}")
    assert ret_pre == -2, f"Expected return code -2 for pre-cancel, got {ret_pre} (err={err_pre})"

    # 5b. Mid-inference active cancellation
    cancel_counter = {"calls": 0}
    def cancel_after_some_calls(user_data):
        cancel_counter["calls"] += 1
        # Trigger cancel after 3 callback polls
        if cancel_counter["calls"] >= 3:
            return 1
        return 0

    mix_multi = signals["MultiChunk_Stereo_12s"]["mix"]
    ret_mid, err_mid, _ = run_native_separation(
        native_func, str(ONNX_PATH), mix_multi, 0, cancel_cb=cancel_after_some_calls
    )
    print(f"Mid-inference cancel returned code: {ret_mid}")
    assert ret_mid == -2, f"Expected return code -2 for mid-cancel, got {ret_mid} (err={err_mid})"

    cancellation_results = {
        "pre_cancel": {"status": "passed", "return_code": ret_pre},
        "mid_cancel": {"status": "passed", "return_code": ret_mid, "polls_before_cancel": cancel_counter["calls"]}
    }

    # 6. Save Report
    full_report = {
        "status": "success",
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "model_path": str(MODEL_PATH),
        "model_hash": actual_th_hash,
        "onnx_path": str(ONNX_PATH),
        "onnx_hash": hashlib.sha256(ONNX_PATH.read_bytes()).hexdigest(),
        "dll_path": str(DLL_PATH),
        "results": case_results,
        "cancellation": cancellation_results
    }

    REPORT_PATH.write_text(json.dumps(full_report, indent=2), encoding="utf-8")
    print(f"\n[PASS] All Gate C native tests passed successfully!")
    print(f"Report saved to: {REPORT_PATH}")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        REPORT_PATH.write_text(json.dumps({"status":"failed", "error":str(error), "traceback":traceback.format_exc(), "timestamp":time.strftime("%Y-%m-%dT%H:%M:%S%z")}, indent=2),encoding="utf-8")
        raise
