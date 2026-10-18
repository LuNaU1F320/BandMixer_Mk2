# Third-party components

BandMixer Mk2 uses the following projects. This notice and each component's own license text are shipped with the installer. Python package metadata and licenses are retained in the embedded runtime's `Lib/site-packages/*.dist-info` folders.

- Tauri / Wry / Tao: MIT or Apache-2.0. https://github.com/tauri-apps/tauri
- miniaudio 0.11.23: public domain or MIT No Attribution. https://github.com/mackron/miniaudio
- SoundTouch 2.3.3: LGPL-2.1-or-later. https://www.surina.net/soundtouch/
  SoundTouch is dynamically linked as `SoundTouch.dll`. Users may replace or rebuild this library, and reverse engineering for debugging changes to this library is permitted. The original source archive, LGPL text, and the unmodified-API wrapper sources are provided in `resources/licenses`. Build the DLL with the sources and flags in `src-tauri/build.rs`; its exported `st_*` ABI is declared in `soundtouch_api.h`.
- audio-separator 0.47.0: MIT. https://github.com/nomadkaraoke/python-audio-separator
- UVR / Demucs: separation algorithms and pretrained model configuration used by audio-separator. https://github.com/Anjok07/ultimatevocalremovergui and https://github.com/facebookresearch/demucs
  The packaged model is Demucs v4 `htdemucs`; retain the Demucs MIT license with its weights. Model files and hashes are listed in `resources/model-manifest.json`.
- PyTorch / TorchAudio / TorchVision: BSD-style licenses, CPU-only wheels. https://pytorch.org/
- CPython 3.12 embedded distribution: Python Software Foundation license, retained as `resources/runtime/LICENSE.txt`. https://www.python.org/
- FFmpeg essentials Windows distribution: GPL build, separate executable, used through command-line invocation. https://www.gyan.dev/ffmpeg/builds/ and https://ffmpeg.org/
  The original license, build version/configuration and corresponding source are retained with release resources. FFmpeg is not linked into the app. No restrictions are placed on replacing the executable.

The full dependency version inventory is generated as `resources/python-packages.json`. Release preparation must preserve upstream notices and corresponding source requirements.
