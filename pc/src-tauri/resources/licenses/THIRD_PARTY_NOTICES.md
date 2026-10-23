# Third-party components

BandMixer Mk2 uses the following projects. This notice and component licenses are shipped with the installer. The native PC bundle excludes the generic Python/PyTorch environment; standalone yt-dlp contains its own runtime and third-party components.

- Tauri / Wry / Tao: MIT or Apache-2.0. https://github.com/tauri-apps/tauri
- miniaudio 0.11.23: public domain or MIT No Attribution. https://github.com/mackron/miniaudio
- SoundTouch 2.3.3: LGPL-2.1-or-later. https://www.surina.net/soundtouch/
  SoundTouch is dynamically linked as `SoundTouch.dll`. Users may replace or rebuild this library, and reverse engineering for debugging changes to this library is permitted. The original source archive, LGPL text, and the unmodified-API wrapper sources are provided in `resources/licenses`. Build the DLL with the sources and flags in `src-tauri/build.rs`; its exported `st_*` ABI is declared in `soundtouch_api.h`.
- Demucs v4 `htdemucs` 955717e8: MIT. https://github.com/facebookresearch/demucs
  The original weights are exported in FP32 using the installed audio-separator 0.47.0 model implementation. PyTorch/audio-separator are build and validation tools, not shipped inference dependencies. Source model and ONNX hashes are fixed in `resources/native-dependencies.json`.
- ONNX Runtime 1.17.1 CPU: MIT. https://github.com/microsoft/onnxruntime
- yt-dlp 2026.10.21 standalone executable: upstream LICENSE and THIRD_PARTY_LICENSES.txt are included under resources/licenses. https://github.com/yt-dlp/yt-dlp
  Its embedded Python and bundled dependencies are distinct from the removed generic separation environment. Retain both upstream notices.
- FFmpeg essentials Windows distribution: GPL build, separate executable, used through command-line invocation. https://www.gyan.dev/ffmpeg/builds/ and https://ffmpeg.org/
  The original license, build version/configuration and corresponding source are retained with release resources. FFmpeg is not linked into the app. No restrictions are placed on replacing the executable.

Native dependency versions and hashes are in `resources/native-dependencies.json`. Release preparation preserves upstream notices and corresponding source requirements.
