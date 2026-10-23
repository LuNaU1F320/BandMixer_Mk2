"""Build reproducible standalone C++ parity and DSP test binaries with MSVC."""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts'
ORT = ROOT / 'native/vendor/onnxruntime'
lock = json.loads((ROOT / 'separation/native-dependencies.json').read_text())
OUT.mkdir(exist_ok=True)
for name, expected in lock['onnxruntime']['files'].items():
    source = ORT / 'lib' / name
    if hashlib.sha256(source.read_bytes()).hexdigest() != expected: raise SystemExit(f'ORT hash mismatch: {source}')
    shutil.copyfile(source, OUT / name)
vswhere = Path('C:/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe')
installation = subprocess.check_output([str(vswhere), '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], text=True).strip()
vcvars = Path(installation) / 'VC/Auxiliary/Build/vcvars64.bat'
if not installation or not vcvars.is_file():
    candidates = sorted(Path('C:/Program Files/Microsoft Visual Studio').glob('*/*/VC/Auxiliary/Build/vcvars64.bat'))
    if not candidates: raise SystemExit('MSVC x64 build environment is missing')
    vcvars = candidates[-1]
commands = [
    f'cl /nologo /O2 /MD /EHsc /std:c++17 /utf-8 /LD /I"{ORT / "include"}" "{ROOT / "native/demucs_engine.cpp"}" /Fo"{OUT / "demucs_engine.obj"}" /Fe"{OUT / "demucs_engine.dll"}" /link /LIBPATH:"{ORT / "lib"}" onnxruntime.lib /IMPLIB:"{OUT / "demucs_engine.lib"}"',
    f'cl /nologo /O2 /MD /EHsc /std:c++17 /utf-8 "{ROOT / "native/test_dsp_standalone.cpp"}" /Fo"{OUT / "test_dsp_standalone.obj"}" /Fe"{OUT / "test_dsp_standalone.exe"}"',
]
batch = OUT / 'build-demucs.cmd'
batch.write_text('@echo off\n' + f'call "{vcvars}" >nul\nif errorlevel 1 exit /b 1\n' + '\nif errorlevel 1 exit /b 1\n'.join(commands) + '\nexit /b %errorlevel%\n', encoding='utf-8')
subprocess.run(['cmd', '/d', '/c', str(batch)], cwd=ROOT.parent, check=True)
