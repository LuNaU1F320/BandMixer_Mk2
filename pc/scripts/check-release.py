"""Validate native bundle inputs without the former Python worker."""
from pathlib import Path
import hashlib, json, subprocess
ROOT = Path(__file__).resolve().parents[1]
RESOURCES = ROOT / 'src-tauri/resources'
subprocess.run(['node', str(ROOT / 'scripts/check-patch-notes.mjs')], check=True)
lock = json.loads((ROOT / 'separation/native-dependencies.json').read_text())
config = json.loads((ROOT / 'src-tauri/tauri.conf.json').read_text())
for key in config['bundle']['resources']:
    if key in ['resources/runtime/', 'resources/models/', 'resources/python-packages.json']:
        raise SystemExit(f'Broad legacy resource mapping forbidden: {key}')
    if not (ROOT / 'src-tauri' / key).exists(): raise SystemExit(f'Missing bundle resource: {key}')
if json.loads((ROOT / 'src-tauri/tauri.offline.conf.json').read_text())['bundle']['windows']['webviewInstallMode']['type'] != 'offlineInstaller':
    raise SystemExit('WebView2 offline installer must remain included')
checks = {RESOURCES / 'models' / lock['model']['file']: lock['model']['sha256'], RESOURCES / 'runtime/yt-dlp.exe': lock['downloader']['sha256']}
checks[RESOURCES / 'models' / lock['model6']['file']] = lock['model6']['sha256']
checks.update({RESOURCES / 'native' / name: value for name, value in lock['onnxruntime']['files'].items()})
for path, expected in checks.items():
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected: raise SystemExit(f'Hash mismatch: {path}')
for name in ['ffmpeg.exe', 'ffprobe.exe', 'yt-dlp.exe']:
    subprocess.run([str(RESOURCES / 'runtime' / name), '--version' if name == 'yt-dlp.exe' else '-version'], check=True, stdout=subprocess.DEVNULL)
for name in ['Demucs-MIT.txt','ONNX-Runtime-MIT.txt','yt-dlp-LICENSE.txt','yt-dlp-THIRD-PARTY.txt','FFmpeg-GPL.txt','ffmpeg-9.0.2-source.tar.xz','SoundTouch-LGPL.txt']:
    if not (RESOURCES / 'licenses' / name).is_file(): raise SystemExit(f'Missing license/source: {name}')
print('Native hashes, allowlisted resources and WebView2 offline configuration passed.')
