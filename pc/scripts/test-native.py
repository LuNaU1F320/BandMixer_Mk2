from pathlib import Path
import json
import os
import shutil
import subprocess
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/native-tests"
OUT.mkdir(parents=True, exist_ok=True)
samples = np.arange(176437, dtype=np.float64) / 44100
signal = .1 * np.sin(2 * np.pi * 440 * samples)
for i, data in enumerate((signal, -signal, signal, signal)):
    sf.write(OUT / f"part{i}.wav", np.column_stack((data, data)), 44100, subtype="FLOAT")
    sf.write(OUT / f"part{i}.flac", np.column_stack((data, data)), 44100, subtype="PCM_24")
    subprocess.run([str(ROOT / "src-tauri/resources/runtime/ffmpeg.exe"), "-v", "error", "-y", "-i", str(OUT / f"part{i}.wav"), "-c:a", "libmp3lame", "-b:a", "128k", "-write_xing", "1", str(OUT / f"part{i}.mp3")], check=True)
build = max((p for p in (ROOT / "src-tauri/target/debug/build").glob("bandmixer-mk2-*/out") if (p / "playback.lib").exists()), key=lambda p: (p / "playback.lib").stat().st_mtime)
compiler = Path("C:/Program Files/Microsoft Visual Studio/18/Community/VC/Auxiliary/Build/vcvars64.bat")
command = f'cl /nologo /MD /EHsc /std:c++17 /utf-8 "{ROOT / "tests/native_playback.cpp"}" "{build / "playback.lib"}" "{build / "SoundTouch.lib"}" /Fe:"{OUT / "native-tests.exe"}" /Fo:"{OUT / "native-tests.obj"}" /link ole32.lib user32.lib advapi32.lib'
batch = OUT / "compile.cmd"
batch.write_text(f'@echo off\ncall "{compiler}" >nul\n{command}\nexit /b %errorlevel%\n', encoding="utf-8")
subprocess.run(["cmd", "/d", "/c", str(batch)], cwd=ROOT, check=True)
shutil.copyfile(build / "SoundTouch.dll", OUT / "SoundTouch.dll")
for extension in (".wav", ".flac", ".mp3"):
    subprocess.run([str(OUT / "native-tests.exe"), str(OUT), extension], check=True)
buffered_command = f'cl /nologo /MD /EHsc /std:c++17 /utf-8 "{ROOT / "tests/native_buffered.cpp"}" "{build / "SoundTouch.lib"}" /Fe:"{OUT / "buffered-tests.exe"}" /Fo:"{OUT / "buffered-tests.obj"}" /link ole32.lib user32.lib advapi32.lib'
batch.write_text(f'@echo off\ncall "{compiler}" >nul\n{buffered_command}\nexit /b %errorlevel%\n', encoding="utf-8")
subprocess.run(["cmd", "/d", "/c", str(batch)], cwd=ROOT, check=True)
subprocess.run([str(OUT / "buffered-tests.exe"), str(OUT)], check=True)
results = []
for speed in (100, 75, 50):
    data = np.fromfile(OUT / f"speed{speed}.f32", dtype=np.float32).reshape(-1, 2)
    segment = data[22050:66150, 0]
    spectrum = np.abs(np.fft.rfft(segment * np.hanning(len(segment))))
    frequency = np.argmax(spectrum) * 44100 / len(segment)
    assert abs(frequency - 440) < 2, (speed, frequency)
    assert np.max(np.abs(data[:, 0] - data[:, 1])) < 1e-6
    result = {"speed": speed / 100, "frames": len(data), "frequencyHz": float(frequency), "peak": float(np.max(np.abs(data)))}
    results.append(result)
    sf.write(OUT / f"listen-{speed}.wav", data, 44100, subtype="PCM_16")
(OUT / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
print(json.dumps(results, indent=2))
