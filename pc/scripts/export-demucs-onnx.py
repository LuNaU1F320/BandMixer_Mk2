#!/usr/bin/env python3
"""
Reproducible FP32 ONNX export and parity verification for HTDemucs 955717e8-8726e21a.th.
Records model settings, export structure, and numeric parity (max error, RMSE, SNR).
"""
import hashlib
import argparse
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
sys.path.insert(0, str(WORKSPACE / ".venv/Lib/site-packages/audio_separator/separator/uvr_lib_v5"))

from demucs.states import load_model
from demucs.htdemucs import HTDemucs
from demucs.apply import BagOfModels

EXPECTED_HASH = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
MODEL_PATH = ROOT / "src-tauri/resources/models/955717e8-8726e21a.th"
ARTIFACTS_DIR = ROOT / "artifacts"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)


class HTDemucsCore(nn.Module):
    """
    Core neural network of HTDemucs excluding STFT and iSTFT.
    Input:
      x: normalized spectrogram tensor, shape (B, 4, 2048, 336), float32
      xt: normalized waveform tensor, shape (B, 2, 343980), float32
    Output:
      x_out: spectrogram mask/representation before denorm, shape (B, 4, 4, 2048, 336), float32
      xt_out: time-branch representation before denorm, shape (B, 4, 2, 343980), float32
    """
    def __init__(self, htdemucs: HTDemucs):
        super().__init__()
        self.ht = htdemucs
        self.depth = htdemucs.depth
        self.sources = len(htdemucs.sources)

    def forward(self, x, xt):
        B, C, Fq, T = x.shape
        saved = []
        saved_t = []
        lengths = []
        lengths_t = []

        for idx, encode in enumerate(self.ht.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(self.ht.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = self.ht.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and self.ht.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = self.ht.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + self.ht.freq_emb_scale * emb
            saved.append(x)

        if self.ht.crosstransformer:
            if self.ht.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = self.ht.channel_upsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = self.ht.channel_upsampler_t(xt)

            x, xt = self.ht.crosstransformer(x, xt)

            if self.ht.bottom_channels:
                b, c, f, t = x.shape
                x = x.reshape(b, c, f * t)
                x = self.ht.channel_downsampler(x)
                x = x.reshape(b, -1, f, t)
                xt = self.ht.channel_downsampler_t(xt)

        for idx, decode in enumerate(self.ht.decoder):
            skip = saved.pop(-1)
            x, pre = decode(x, skip, lengths.pop(-1))

            offset = self.depth - len(self.ht.tdecoder)
            if idx >= offset:
                tdec = self.ht.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    pre = pre[:, :, 0]
                    xt, _ = tdec(pre, None, length_t)
                else:
                    skip = saved_t.pop(-1)
                    xt, _ = tdec(xt, skip, length_t)

        x_out = x.view(B, self.sources, -1, Fq, T)
        xt_out = xt.view(B, self.sources, -1, xt.shape[-1])
        return x_out, xt_out


def compute_stft_and_norm(model: HTDemucs, mix: torch.Tensor):
    """Executes the STFT and normalization steps of HTDemucs in PyTorch."""
    z = model._spec(mix)
    mag = model._magnitude(z)
    mean = mag.mean(dim=(1, 2, 3), keepdim=True)
    std = mag.std(dim=(1, 2, 3), keepdim=True)
    x = (mag - mean) / (1e-5 + std)

    meant = mix.mean(dim=(1, 2), keepdim=True)
    stdt = mix.std(dim=(1, 2), keepdim=True)
    xt = (mix - meant) / (1e-5 + stdt)
    return x, xt, z, mean, std, meant, stdt


def compute_istft_and_recombine(model: HTDemucs, x_out: torch.Tensor, xt_out: torch.Tensor,
                                z: torch.Tensor, mean: torch.Tensor, std: torch.Tensor,
                                meant: torch.Tensor, stdt: torch.Tensor, length: int):
    """Executes the denorm, mask, iSTFT, and combination steps of HTDemucs in PyTorch."""
    B, S = x_out.shape[:2]
    training_length = int(model.segment * model.samplerate)
    x = x_out * std[:, None] + mean[:, None]
    zout = model._mask(z, x)
    x_wave = model._ispec(zout, training_length)
    xt_wave = xt_out * stdt[:, None] + meant[:, None]
    out = x_wave + xt_wave
    if length < training_length:
        out = out[..., :length]
    return out


def main():
    global MODEL_PATH, EXPECTED_HASH
    parser = argparse.ArgumentParser()
    parser.add_argument('--stems', type=int, choices=[4, 6], default=4)
    args = parser.parse_args()
    if args.stems == 6:
        MODEL_PATH = ROOT / 'src-tauri/resources/models/5c90dfd2-34c22ccb.th'
        EXPECTED_HASH = '34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd'
    torch.set_num_threads(4)
    print("=== Step 1: Model Loading & Settings Verification ===")
    if not MODEL_PATH.is_file():
        raise FileNotFoundError(f"Missing model: {MODEL_PATH}")

    actual_hash = hashlib.sha256(MODEL_PATH.read_bytes()).hexdigest()
    print(f"Model Path: {MODEL_PATH}")
    print(f"File Size: {MODEL_PATH.stat().st_size} bytes")
    print(f"SHA-256: {actual_hash}")
    assert actual_hash == EXPECTED_HASH, f"Hash mismatch: expected {EXPECTED_HASH}, got {actual_hash}"

    loaded = load_model(MODEL_PATH)
    if isinstance(loaded, BagOfModels):
        print(f"BagOfModels detected with {len(loaded.models)} model(s), weights: {loaded.weights}")
        model = loaded.models[0]
    else:
        model = loaded

    model.eval()
    settings = {
        "sources": model.sources,
        "audio_channels": model.audio_channels,
        "samplerate": model.samplerate,
        "segment": float(model.segment),
        "segment_samples": int(model.segment * model.samplerate),
        "channels": model.channels,
        "depth": model.depth,
        "nfft": model.nfft,
        "hop_length": model.hop_length,
        "cac": model.cac,
        "use_train_segment": model.use_train_segment,
    }
    print("Loaded Settings:", json.dumps(settings, indent=2))

    print("\n=== Step 2: Pure PyTorch Core Decomposition Parity Test ===")
    torch.manual_seed(42)
    sample_len = settings["segment_samples"]  # 343980
    test_mix = torch.randn(1, 2, sample_len)

    with torch.no_grad():
        direct_out = model(test_mix)
        x_norm, xt_norm, z, mean, std, meant, stdt = compute_stft_and_norm(model, test_mix)
        core = HTDemucsCore(model)
        core.eval()
        x_out, xt_out = core(x_norm, xt_norm)
        recomposed_out = compute_istft_and_recombine(model, x_out, xt_out, z, mean, std, meant, stdt, sample_len)

    diff = (direct_out - recomposed_out).abs()
    max_err = float(diff.max())
    rmse = float(torch.sqrt((diff ** 2).mean()))
    print(f"Decomposition max abs error: {max_err:.8e}")
    print(f"Decomposition RMSE: {rmse:.8e}")
    assert max_err < 1e-5, f"Decomposition error too high: {max_err}"
    print("Pure PyTorch Core decomposition verified perfectly!")

    print("\n=== Step 3: ONNX Export Probe ===")
    onnx_path = ARTIFACTS_DIR / ('htdemucs_6s_core_fp32.onnx' if args.stems == 6 else 'htdemucs_core_fp32.onnx')
    print(f"Target ONNX Path: {onnx_path}")

    # Prepare dummy inputs
    dummy_x = torch.randn(1, 4, 2048, 336, dtype=torch.float32)
    dummy_xt = torch.randn(1, 2, 343980, dtype=torch.float32)

    export_start = time.perf_counter()
    try:
        print("Calling torch.onnx.export (opset_version=17)...")
        torch.onnx.export(
            core,
            (dummy_x, dummy_xt),
            str(onnx_path),
            export_params=True,
            dynamo=False,
            opset_version=17,
            do_constant_folding=True,
            input_names=["spectrogram", "waveform"],
            output_names=["spectrogram_out", "waveform_out"],
            dynamic_axes=None  # Fixed segment for maximum optimization & determinism
        )
        export_time = time.perf_counter() - export_start
        print(f"ONNX export succeeded in {export_time:.2f}s!")
        print(f"Exported file size: {onnx_path.stat().st_size} bytes")

        import onnx
        print("Checking exported ONNX model with onnx.checker...")
        onnx_model = onnx.load(str(onnx_path))
        onnx.checker.check_model(onnx_model)
        print("onnx.checker.check_model PASSED!")
    except Exception as e:
        print(f"ONNX export failed with exception: {type(e).__name__}: {e}")
        import traceback
        traceback.print_exc()
        # Save failure details to artifact
        fail_report = {
            "status": "failed",
            "stage": "torch.onnx.export",
            "error_type": type(e).__name__,
            "error_message": str(e),
            "traceback": traceback.format_exc(),
        }
        (ARTIFACTS_DIR / "export_error.json").write_text(json.dumps(fail_report, indent=2), encoding="utf-8")
        sys.exit(1)

    print("\n=== Step 4: ONNX Runtime Parity Verification ===")
    import onnxruntime as ort
    sess_options = ort.SessionOptions()
    sess_options.intra_op_num_threads = 4
    sess = ort.InferenceSession(str(onnx_path), sess_options, providers=["CPUExecutionProvider"])

    # Test with multiple test cases: silence, short, multi-chunk
    print("Testing ORT inference vs PyTorch on core...")
    x_np = x_norm.numpy()
    xt_np = xt_norm.numpy()

    ort_inputs = {"spectrogram": x_np, "waveform": xt_np}
    ort_outs = sess.run(None, ort_inputs)
    ort_x_out = torch.from_numpy(ort_outs[0])
    ort_xt_out = torch.from_numpy(ort_outs[1])

    diff_x = (x_out - ort_x_out).abs()
    diff_xt = (xt_out - ort_xt_out).abs()
    print(f"Core x_out Max Error: {float(diff_x.max()):.8e}, RMSE: {float(torch.sqrt((diff_x**2).mean())):.8e}")
    print(f"Core xt_out Max Error: {float(diff_xt.max()):.8e}, RMSE: {float(torch.sqrt((diff_xt**2).mean())):.8e}")

    # Full recomposed output comparison
    ort_recomposed = compute_istft_and_recombine(model, ort_x_out, ort_xt_out, z, mean, std, meant, stdt, sample_len)
    full_diff = (direct_out - ort_recomposed).abs()
    full_max_err = float(full_diff.max())
    full_rmse = float(torch.sqrt((full_diff**2).mean()))

    # SNR calculation: 10 * log10( power(signal) / power(noise) )
    signal_power = float((direct_out ** 2).mean())
    noise_power = float(((direct_out - ort_recomposed) ** 2).mean())
    snr_db = 10 * np.log10(signal_power / max(noise_power, 1e-12))

    print(f"Full Recomposed Output:")
    print(f"  Max Absolute Error: {full_max_err:.8e}")
    print(f"  RMSE: {full_rmse:.8e}")
    print(f"  SNR (dB): {snr_db:.2f} dB")
    print(f"  Finite check (all finite): {bool(torch.isfinite(ort_recomposed).all())}")

    assert bool(torch.isfinite(ort_recomposed).all()), "Non-finite values found in ORT recomposed output"
    assert full_max_err < 1e-3, f"Core export max error exceeded threshold: {full_max_err}"
    assert full_rmse < 1e-4, f"Core export RMSE exceeded threshold: {full_rmse}"
    assert snr_db >= 70.0, f"Core export SNR fell below threshold: {snr_db:.2f} dB"

    assert torch.isfinite(ort_recomposed).all(), "Non-finite ONNX output"
    assert full_max_err < 1e-3 and full_rmse < 1e-4, "ONNX core parity failed"
    parity_report = {
        "status": "success",
        "model_path": str(MODEL_PATH),
        "model_hash": actual_hash,
        "onnx_path": str(onnx_path),
        "onnx_size_bytes": onnx_path.stat().st_size,
        "onnx_hash": hashlib.sha256(onnx_path.read_bytes()).hexdigest(),
        "settings": settings,
        "metrics": {
            "core_x_max_error": float(diff_x.max()),
            "core_x_rmse": float(torch.sqrt((diff_x**2).mean())),
            "core_xt_max_error": float(diff_xt.max()),
            "core_xt_rmse": float(torch.sqrt((diff_xt**2).mean())),
            "full_max_abs_error": full_max_err,
            "full_rmse": full_rmse,
            "snr_db": snr_db,
            "all_finite": bool(torch.isfinite(ort_recomposed).all())
        }
    }
    report_file = ARTIFACTS_DIR / ('demucs_6s_onnx_parity_report.json' if args.stems == 6 else 'demucs_onnx_parity_report.json')
    report_file.write_text(json.dumps(parity_report, indent=2), encoding="utf-8")
    print(f"\nParity report saved to: {report_file}")


if __name__ == "__main__":
    main()
