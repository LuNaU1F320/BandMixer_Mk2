"""Compile and run the real storage hooks against isolated test folders."""
from pathlib import Path
import os
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
NSIS = Path(os.environ.get("LOCALAPPDATA", "")) / "tauri/NSIS/makensis.exe"


def main():
    with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as directory:
        temp = Path(directory)
        settings = temp / "app-data"
        legacy = settings / "library"
        legacy.mkdir(parents=True)
        sentinel = legacy / "library.json"
        sentinel.write_bytes(b'{"tracks":[],"selectedId":null}')
        selected = temp / "한글 라이브러리 🎵"
        hooks = (ROOT / "src-tauri/installer/runtime-hooks.nsh").read_text(encoding="utf-8")
        hooks = hooks.replace(r"$APPDATA\app.bandmixer.mk2", str(settings))
        (temp / "hooks.nsh").write_text(hooks, encoding="utf-8-sig")
        source = f'''Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!define PRODUCTNAME "BandMixer Mk2"
!define VERSION "0.3.3"
!include "{temp / 'hooks.nsh'}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Korean"
!insertmacro MUI_LANGUAGE "English"
!include "{ROOT / 'src-tauri/installer/Korean.nsh'}"
!include "{ROOT / 'src-tauri/installer/English.nsh'}"
Name "Library storage hook test"
OutFile "{temp / 'storage-test.exe'}"
RequestExecutionLevel user
SilentInstall silent
SetCompress off
Section
  Call LoadLibraryDirectory
  FileOpen $1 "{temp / 'observed.txt'}" w
  FileWriteUTF16LE /BOM $1 "$LibraryDirectory"
  FileClose $1
  IfFileExists "{settings / 'library-path.txt'}" existing first
  first:
    StrCmp $LibraryDirectory "{legacy}" choose failed_first
  existing:
    StrCmp $LibraryDirectory "{selected}" choose failed_existing
  choose:
    StrCpy $LibraryDirectory "{selected}"
    Call ValidateLibraryDirectory
    FileOpen $1 "{temp / 'validated.txt'}" w
    FileWriteUTF16LE $1 "$LibraryDirectory"
    FileClose $1
    !insertmacro NSIS_HOOK_POSTINSTALL
    StrCpy $LibraryDirectory ""
    Call LoadLibraryDirectory
    StrCmp $LibraryDirectory "{selected}" done failed_saved
  failed_first:
    SetErrorLevel 11
    Quit
  failed_existing:
    SetErrorLevel 12
    Quit
  failed_saved:
    SetErrorLevel 13
    Quit
  done:
    SetErrorLevel 0
SectionEnd
'''
        script = temp / "storage-test.nsi"
        script.write_text(source, encoding="utf-8-sig")
        result = subprocess.run([str(NSIS), "/V2", str(script)], capture_output=True)
        if result.returncode:
            raise RuntimeError(result.stdout.decode("utf-8", errors="replace") + result.stderr.decode("utf-8", errors="replace"))
        for _ in range(2):
            result = subprocess.run([str(temp / "storage-test.exe"), "/S"])
            if result.returncode:
                observed = (temp / "observed.txt").read_text(encoding="utf-16")
                config = settings / "library-path.txt"
                saved = config.read_bytes() if config.exists() else None
                validated = (temp / "validated.txt").read_bytes()
                raise RuntimeError(f"NSIS storage test failed: exit={result.returncode}, initial={observed!r}, validated={validated!r}, saved={saved!r}")
            assert (settings / "library-path.txt").read_text(encoding="utf-16") == str(selected)
            assert selected.is_dir()
            assert sentinel.read_bytes() == b'{"tracks":[],"selectedId":null}'
        print("NSIS compile and isolated fresh/reinstall storage hooks passed: Unicode path, persisted selection, original library preserved")


if __name__ == "__main__":
    main()
