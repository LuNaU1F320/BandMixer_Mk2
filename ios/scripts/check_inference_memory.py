"""Compare SCNet CPU allocation policies in isolated host processes, not iPad evidence."""
import argparse
import ctypes
import json
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]


def peak_bytes():
    if sys.platform == "win32":
        from ctypes import wintypes
        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in ("PeakWorkingSetSize", "WorkingSetSize",
                "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
                "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage", "PrivateUsage")]
        counters = Counters(); counters.cb = ctypes.sizeof(counters)
        current = ctypes.windll.kernel32.GetCurrentProcess
        current.restype = wintypes.HANDLE
        query = ctypes.windll.psapi.GetProcessMemoryInfo
        query.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
        if not query(current(), ctypes.byref(counters), counters.cb):
            raise ctypes.WinError()
        return counters.PeakWorkingSetSize
    import resource
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == "darwin" else peak * 1024


def child(policy, directory):
    # Match the app's pinned runtime when the existing Windows package is available.
    pinned = ROOT / "android/tools/ort117"
    if sys.platform == "win32" and pinned.exists():
        sys.path.insert(0, str(pinned))
    import numpy as np
    import onnxruntime as ort
    pcm = np.fromfile(ROOT / "android/app/src/test/resources/scnet/input.pcm", dtype="<i2")
    audio = np.zeros((2, 345088), np.float32)
    samples = pcm.reshape(-1, 2).T.astype(np.float32) / 32768
    count = min(samples.shape[1], 343980)
    audio[:, :count] = samples[:, :count]
    padded = np.pad(audio, ((0, 0), (2048, 2048)), mode="reflect")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 4096, axis=1)[:, ::1024, :]
    spectrum = np.fft.rfft(windows, axis=-1, norm="ortho").transpose(0, 2, 1)
    values = np.stack((spectrum.real, spectrum.imag), axis=1).astype(np.float32).reshape(1, 4, 2049, 338)
    values = (values - values.mean()) / (values.std(ddof=1) + 1e-5)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4 if policy == "baseline" else 2
    options.inter_op_num_threads = 1
    if policy != "baseline":
        options.enable_cpu_mem_arena = False
        options.enable_mem_pattern = False
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        options.add_session_config_entry("session.inter_op.allow_spinning", "0")
    contract = json.loads((ROOT / "android/app/src/main/assets/models/model.json").read_text())
    session = ort.InferenceSession(str(ROOT / "android/app/src/main/assets/models" / contract["file"]),
                                   options, providers=["CPUExecutionProvider"])
    output = np.empty((1, 4, 4, 2049, 338), np.float32)
    binding = session.io_binding()
    binding.bind_cpu_input("mix_spec", values)
    binding.bind_output("stems_spec", "cpu", element_type=np.float32, shape=output.shape, buffer_ptr=output.ctypes.data)
    durations = []
    for _ in range(2):
        started = time.perf_counter(); session.run_with_iobinding(binding)
        durations.append(time.perf_counter() - started)
        assert np.isfinite(output).all()
    result = {"policy": policy, "runtime": ort.__version__, "seconds": durations, "peak_rss_bytes": peak_bytes()}
    np.save(directory / (policy + ".npy"), output)
    (directory / (policy + ".json")).write_text(json.dumps(result, indent=2))
    print(json.dumps(result), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--child", choices=["baseline", "bounded"])
    parser.add_argument("--output", type=Path, default=ROOT / "ios/build/inference-memory")
    args = parser.parse_args(); args.output.mkdir(parents=True, exist_ok=True)
    if args.child:
        child(args.child, args.output)
    else:
        for policy in ("baseline", "bounded"):
            subprocess.run([sys.executable, __file__, "--child", policy, "--output", str(args.output)], check=True)
        import numpy as np
        old = np.load(args.output / "baseline.npy"); new = np.load(args.output / "bounded.npy")
        np.testing.assert_allclose(new, old, atol=2e-4, rtol=2e-4)
        report = {"scope": "isolated host CPU processes; not iOS memory or speed proof",
                  "maximum_output_delta": float(np.max(np.abs(new - old))),
                  "runs": [json.loads((args.output / (p + ".json")).read_text()) for p in ("baseline", "bounded")]}
        (args.output / "comparison.json").write_text(json.dumps(report, indent=2))
        print(json.dumps(report))
