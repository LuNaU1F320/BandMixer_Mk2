from pathlib import Path
import ctypes
from ctypes import wintypes
import json
import subprocess
import time
import uuid
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/separation-check"
OUT.mkdir(parents=True, exist_ok=True)
RUNTIME = ROOT / "src-tauri/resources/runtime"
source = OUT / "한글 원곡 test.flac"
t = np.arange(44100 * 8) / 44100
audio = .08 * np.sin(2*np.pi*220*t) + .06*np.sin(2*np.pi*440*t) + .04*np.sin(2*np.pi*(660*t + 10*t*t))
audio += np.where(np.mod(t, .5) < .025, .05*np.sin(2*np.pi*80*t)*np.exp(-np.mod(t,.5)*60), 0)
sf.write(source, np.column_stack((audio, audio)), 44100, subtype="PCM_24")
before = source.read_bytes()
output = OUT / ("parts-" + uuid.uuid4().hex); output.mkdir(exist_ok=True)
request = OUT / "request.json"
request.write_text(json.dumps({"mode":"separate", "source":str(source), "output":str(output)}, ensure_ascii=False), encoding="utf-8")

class Counters(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [(name, ctypes.c_size_t) for name in ["peakWorkingSet", "workingSet", "peakPaged", "paged", "peakNonPaged", "nonPaged", "pagefile", "peakPagefile"]]

ctypes.windll.kernel32.OpenProcess.restype = wintypes.HANDLE
process = subprocess.Popen([str(RUNTIME / "python.exe"), "-B", "-u", str(RUNTIME / "worker.py"), "--request", str(request), "--models", str(ROOT / "src-tauri/resources/models")], stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=0x08000000)
handle = ctypes.windll.kernel32.OpenProcess(0x0410, False, process.pid)
ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
peak = 0; started = time.perf_counter()
while process.poll() is None:
    counters = Counters(); counters.cb = ctypes.sizeof(counters)
    if ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(counters), counters.cb): peak = max(peak, counters.peakWorkingSet)
    time.sleep(.1)
stdout, stderr = process.communicate()
ctypes.windll.kernel32.CloseHandle.argtypes = [wintypes.HANDLE]; ctypes.windll.kernel32.CloseHandle(handle)
(OUT / "worker.stdout.jsonl").write_bytes(stdout); (OUT / "worker.stderr.log").write_bytes(stderr)
print(stdout.decode('utf-8', errors='replace'))
if process.returncode: print(stderr.decode('utf-8', errors='replace')); raise SystemExit(process.returncode)
results = {"sourceSeconds":8, "elapsedSeconds":round(time.perf_counter()-started, 3), "workerPeakMiB":round(peak/1024/1024, 2), "stems":[]}
for stem in ["vocals", "drums", "bass", "other"]:
    path = output / f"{stem}.mp3"; info = sf.info(path)
    assert (info.frames, info.samplerate, info.channels) == (352800, 44100, 2), info
    samples, _ = sf.read(path); assert np.isfinite(samples).all()
    results["stems"].append({"name":stem,"frames":info.frames,"bytes":path.stat().st_size,"peak":float(np.max(np.abs(samples)))})
assert source.read_bytes() == before
assert sorted(p.name for p in output.iterdir()) == ["bass.mp3", "drums.mp3", "other.mp3", "vocals.mp3"]
(OUT / "results.json").write_text(json.dumps(results,indent=2), encoding="utf-8")
print(json.dumps(results, indent=2))
