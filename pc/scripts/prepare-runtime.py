"""Prepare allowlisted native resources; preserve the old local Python environment."""
from pathlib import Path
import argparse, hashlib, json, shutil, urllib.request, zipfile
ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent
RESOURCES = ROOT / 'src-tauri/resources'
LOCK = json.loads((ROOT / 'separation/native-dependencies.json').read_text())
def digest(path):
    with path.open('rb') as stream: return hashlib.file_digest(stream, 'sha256').hexdigest()
def verified(path, expected):
    if not path.is_file() or digest(path) != expected: raise SystemExit(f'Hash mismatch or missing file: {path}')
def fetch(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(target.suffix + '.download')
    urllib.request.urlretrieve(url, temporary)
    temporary.replace(target)
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--skip-model-download', action='store_true', help='Compatibility flag; model export is always local.')
    parser.parse_args()
    runtime = RESOURCES / 'runtime'
    runtime.mkdir(parents=True, exist_ok=True)
    for model in (LOCK['model'], LOCK['model6']):
        destination = RESOURCES / 'models' / model['file']
        if not destination.is_file() or digest(destination) != model['sha256']:
            source = ROOT / 'artifacts' / model['file']
            verified(source, model['sha256'])
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
        verified(destination, model['sha256'])
    ort = ROOT / 'native/vendor/onnxruntime'
    if not (ort / 'include/onnxruntime_cxx_api.h').is_file():
        previous = WORKSPACE / 'ios/build/deps/onnxruntime-win-x64-1.17.1'
        if previous.is_dir(): shutil.copytree(previous, ort, dirs_exist_ok=True)
        else:
            archive = WORKSPACE / '.tools/onnxruntime-win-x64-1.17.1.zip'
            if not archive.is_file(): fetch(LOCK['onnxruntime']['url'], archive)
            unpack = WORKSPACE / '.tools/onnxruntime-1.17.1'
            with zipfile.ZipFile(archive) as package: package.extractall(unpack)
            shutil.copytree(unpack / 'onnxruntime-win-x64-1.17.1', ort, dirs_exist_ok=True)
    for name, expected in LOCK['onnxruntime']['headers'].items(): verified(ort / 'include' / name, expected)
    native = RESOURCES / 'native'
    native.mkdir(exist_ok=True)
    crt = sorted(Path('C:/Program Files/Microsoft Visual Studio').glob('*/*/VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT'))
    if not crt: raise SystemExit('Visual C++ x64 redistributable DLLs are missing')
    for name in ['msvcp140.dll','msvcp140_1.dll','msvcp140_2.dll','msvcp140_atomic_wait.dll','msvcp140_codecvt_ids.dll','vcruntime140.dll','vcruntime140_1.dll']:
        shutil.copyfile(crt[-1] / name, native / name)
    for name, expected in LOCK['onnxruntime']['files'].items():
        source = ort / 'lib' / name
        verified(source, expected)
        shutil.copyfile(source, native / name)
    downloader = runtime / 'yt-dlp.exe'
    if not downloader.is_file() or digest(downloader) != LOCK['downloader']['sha256']:
        candidate = WORKSPACE / '.tools/yt-dlp-2026.10.21.exe'
        if not candidate.is_file(): fetch(LOCK['downloader']['url'], candidate)
        verified(candidate, LOCK['downloader']['sha256'])
        shutil.copyfile(candidate, downloader)
    for name in ('ffmpeg.exe', 'ffprobe.exe'):
        if not (runtime / name).is_file(): shutil.copyfile(next((WORKSPACE / '.tools/ffmpeg').glob(f'*/bin/{name}')), runtime / name)
    licenses = RESOURCES / 'licenses'
    licenses.mkdir(exist_ok=True)
    for url, name in [
        ('https://raw.githubusercontent.com/microsoft/onnxruntime/v1.17.1/LICENSE', 'ONNX-Runtime-MIT.txt'),
        ('https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.10.21/LICENSE', 'yt-dlp-LICENSE.txt'),
        ('https://raw.githubusercontent.com/yt-dlp/yt-dlp/2026.10.21/THIRD_PARTY_LICENSES.txt', 'yt-dlp-THIRD-PARTY.txt'),
        ('https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz', 'ffmpeg-9.0.2-source.tar.xz'),
    ]:
        if not (licenses / name).is_file(): fetch(url, licenses / name)
    shutil.copyfile(ROOT / 'THIRD_PARTY_NOTICES.md', licenses / 'THIRD_PARTY_NOTICES.md')
    archive = WORKSPACE / '.tools/soundtouch.tar.gz'
    if not archive.is_file(): raise SystemExit('Run scripts/setup-native.ps1 first (SoundTouch source archive missing)')
    shutil.copyfile(archive, licenses / 'soundtouch-2.3.3-source.tar.gz')
    print('Native runtime prepared; legacy local Python is preserved but excluded from the bundle.')
if __name__ == '__main__': main()
