"""Build one offline CPU installer; no external runtime archive is needed."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parent

def main():
    subprocess.run([str(WORKSPACE / ".venv/Scripts/python.exe"), str(ROOT / "scripts/check-release.py")], cwd=ROOT, check=True)
    env = os.environ.copy()
    cargo_home = WORKSPACE / ".tools/cargo"
    rustup_home = WORKSPACE / ".tools/rustup"
    if cargo_home.exists():
        env["CARGO_HOME"] = str(cargo_home)
        env["RUSTUP_HOME"] = str(rustup_home)
        cargo_bin = str(cargo_home / "bin")
        if cargo_bin not in env.get("PATH", ""):
            env["PATH"] = f"{cargo_bin};{env.get('PATH', '')}"
    subprocess.run(["node", str(ROOT / "node_modules/@tauri-apps/cli/tauri.js"), "build", "--config", str(ROOT / "src-tauri/tauri.offline.conf.json")], cwd=ROOT, env=env, check=True)
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    source = ROOT / f"src-tauri/target/release/bundle/nsis/BandMixer Mk2_{version}_x64-setup.exe"
    import datetime
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    output = ROOT / "Build" / f"BandMixer Mk2_{version}_x64-setup-native-{stamp}.exe"
    if output.exists(): raise SystemExit(f"Refusing to overwrite: {output}")
    output.parent.mkdir(exist_ok=True)
    shutil.copyfile(source, output)
    with output.open("rb") as file: digest = hashlib.file_digest(file, "sha256").hexdigest()
    output.with_suffix(".exe.sha256").write_text(digest, encoding="ascii")
    print(f"Offline CPU installer: {output} ({output.stat().st_size / 1024**2:.2f} MiB)")

if __name__ == "__main__": main()
