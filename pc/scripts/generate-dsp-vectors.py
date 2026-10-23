#!/usr/bin/env python3
"""
Generates reproducible test vectors from PyTorch reference model for C++ DemucsDSP verification.
Covers true stereo inputs, high frequency tones, and boundary transients.
"""
import json
from pathlib import Path
import sys

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
sys.path.insert(0, str(WORKSPACE / ".venv/Lib/site-packages/audio_separator/separator/uvr_lib_v5"))

from demucs.states import load_model
from demucs.apply import BagOfModels

def main():
    model_path = ROOT / "src-tauri/resources/models/955717e8-8726e21a.th"
    loaded = load_model(model_path)
    ht = loaded.models[0] if isinstance(loaded, BagOfModels) else loaded
    ht.eval()

    torch.manual_seed(1234)
    t = torch.arange(343980, dtype=torch.float32) / 44100.0
    l = 0.1 * torch.sin(2 * np.pi * 300 * t) + 0.05 * torch.sin(2 * np.pi * 1200 * t)
    r = 0.08 * torch.sin(2 * np.pi * 450 * t) + 0.06 * torch.sin(2 * np.pi * 800 * t)
    # Add transients at boundary
    l[:2048] += 0.2 * torch.exp(-torch.arange(2048, dtype=torch.float32) / 200.0)
    r[-2048:] += 0.2 * torch.exp(-torch.flip(torch.arange(2048, dtype=torch.float32), [0]) / 200.0)

    chunk_stereo = torch.stack([l, r], dim=0)

    # PyTorch forward
    z = ht._spec(chunk_stereo[None])
    mag = ht._magnitude(z)
    spec_mean = mag.mean(dim=(1, 2, 3), keepdim=True)
    spec_std = mag.std(dim=(1, 2, 3), keepdim=True)
    spec_norm = (mag - spec_mean) / (1e-5 + spec_std)

    wave_mean = chunk_stereo[None].mean(dim=(1, 2), keepdim=True)
    wave_std = chunk_stereo[None].std(dim=(1, 2), keepdim=True)
    wave_norm = (chunk_stereo[None] - wave_mean) / (1e-5 + wave_std)

    out_dir = ROOT / "artifacts/dsp_test"
    out_dir.mkdir(parents=True, exist_ok=True)

    (out_dir / "in_l.bin").write_bytes(l.numpy().astype(np.float32).tobytes())
    (out_dir / "in_r.bin").write_bytes(r.numpy().astype(np.float32).tobytes())
    (out_dir / "py_spec_norm.bin").write_bytes(spec_norm[0].numpy().astype(np.float32).tobytes())
    (out_dir / "py_wave_norm.bin").write_bytes(wave_norm[0].numpy().astype(np.float32).tobytes())

    # PyTorch backward
    spec_out = torch.randn(1, 4, 4, 2048, 336, dtype=torch.float32)
    wave_out = torch.randn(1, 4, 2, 343980, dtype=torch.float32)

    x_denorm = spec_out * spec_std[:, None] + spec_mean[:, None]
    zout = ht._mask(z, x_denorm)
    x_ispec = ht._ispec(zout, 343980)
    xt_denorm = wave_out * wave_std[:, None] + wave_mean[:, None]
    recombined = x_ispec + xt_denorm

    (out_dir / "spec_out.bin").write_bytes(spec_out[0].numpy().astype(np.float32).tobytes())
    (out_dir / "wave_out.bin").write_bytes(wave_out[0].numpy().astype(np.float32).tobytes())
    (out_dir / "py_ispec.bin").write_bytes(x_ispec[0].numpy().astype(np.float32).tobytes())
    (out_dir / "py_recombined.bin").write_bytes(recombined[0].numpy().astype(np.float32).tobytes())

    stats = {
        "spec_mean": float(spec_mean.item()),
        "spec_std": float(spec_std.item()),
        "wave_mean": float(wave_mean.item()),
        "wave_std": float(wave_std.item()),
    }
    (out_dir / "stats.json").write_text(json.dumps(stats, indent=2))
    print(f"DSP test vectors successfully saved to: {out_dir}")

if __name__ == "__main__":
    main()
