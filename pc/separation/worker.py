"""One-shot local worker. JSON lines are the only stdout protocol; diagnostics go to stderr."""
from __future__ import annotations
import argparse
import contextlib
import hashlib
import json
import logging
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import traceback
from urllib.parse import parse_qs, urlparse

STEMS = ("vocals", "drums", "bass", "other")

def emit(stage: str, detail: str, progress: float | None = None) -> None:
    sys.__stdout__.write(json.dumps({"active": True, "stage": stage, "detail": detail, "progress": progress}, ensure_ascii=False) + "\n")
    sys.__stdout__.flush()

def decode(source: Path, target: Path, ffmpeg: Path) -> None:
    if source.suffix.lower() not in {".wav", ".mp3", ".flac", ".ogg"} or not source.is_file():
        raise ValueError("WAV·MP3·FLAC·OGG 파일만 지원합니다.")
    codec = ["-c:a", "flac", "-sample_fmt", "s32"]
    result = subprocess.run([str(ffmpeg), "-nostdin", "-v", "error", "-y", "-i", str(source), "-vn", "-ac", "2", "-ar", "44100"] + codec + [str(target)], capture_output=True, creationflags=0x08000000 if os.name == "nt" else 0)
    if result.returncode:
        raise ValueError(f"음원을 읽지 못했습니다: {source.name}\n{result.stderr.decode('utf-8', errors='replace')[-1500:]}")

def block_network(*args, **kwargs):
    raise RuntimeError("오프라인 분리 엔진은 네트워크에 연결하지 않습니다. 모델 패키지를 확인하세요.")


def encode_mp3(target: Path, frames: int, ffmpeg: Path, *, source: Path | None = None, samples=None) -> None:
    """Encode once, retaining the Xing/LAME delay and padding information."""
    import soundfile as sf
    command = [str(ffmpeg), "-nostdin", "-v", "error", "-y"]
    payload = None
    if source is not None:
        command += ["-i", str(source)]
    else:
        command += ["-f", "f32le", "-ar", "44100", "-ac", "2", "-i", "pipe:0"]
        payload = memoryview(samples).cast("B")
    command += ["-vn", "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2", "-write_xing", "1", str(target)]
    result = subprocess.run(command, input=payload, capture_output=True, creationflags=0x08000000 if os.name == "nt" else 0)
    if result.returncode:
        raise ValueError(f"MP3 저장에 실패했습니다: {result.stderr.decode('utf-8', errors='replace')[-1500:]}")
    info = sf.info(target)
    if (info.frames, info.samplerate, info.channels) != (frames, 44100, 2):
        raise ValueError("압축 결과의 길이·샘플레이트·채널이 일치하지 않습니다.")

def separate(source: Path, output: Path, models: Path, ffmpeg: Path) -> None:
    import numpy as np
    import soundfile as sf
    emit("decoding", "원곡을 스테레오 44.1kHz로 읽고 있습니다.")
    decoded = output / "input.flac"
    decode(source, decoded, ffmpeg)
    info = sf.info(decoded)
    if not info.frames:
        raise ValueError("빈 음원입니다.")
    emit("loading", "분리 모델을 불러오는 중입니다.")
    from audio_separator.separator import Separator

    class OfflineSeparator(Separator):
        def download_file_if_not_exists(self, url, output_path):
            if not Path(output_path).is_file():
                raise FileNotFoundError(f"내장 모델 파일이 없습니다: {Path(output_path).name}")

    socket.socket.connect = block_network
    socket.create_connection = block_network
    separator = OfflineSeparator(model_file_dir=str(models), output_dir=str(output), output_format="FLAC", sample_rate=44100, use_soundfile=True, normalization_threshold=1.0, amplification_threshold=0.0, log_level=logging.WARNING, demucs_params={"segment_size": "Default", "shifts": 1, "overlap": 0.25, "segments_enabled": True})
    separator.load_model("htdemucs.yaml")
    written = 0

    def write_balanced(stem_path, samples):
        nonlocal written
        samples = np.asarray(samples, dtype=np.float32)
        if samples.shape != (info.frames, 2) or not np.isfinite(samples).all():
            raise ValueError("모델 출력의 길이·채널 또는 샘플 값이 올바르지 않습니다.")
        samples = np.ascontiguousarray(np.clip(samples, -1.0, 1.0), dtype="<f4")
        target = (output / Path(stem_path).stem).with_suffix(".mp3")
        encode_mp3(target, info.frames, ffmpeg, samples=samples)
        written += 1
        emit("writing", f"파트 저장 중 ({written}/4)", written / 4)

    separator.model_instance.write_audio = write_balanced
    names = {"Vocals": "vocals", "Drums": "drums", "Bass": "bass", "Other": "other"}
    emit("separating", "CPU에서 4파트 분리 중입니다.")
    separator.separate(str(decoded), custom_output_names=names)
    for stem in STEMS:
        part = sf.info(output / f"{stem}.mp3")
        if (part.frames, part.samplerate, part.channels) != (info.frames, 44100, 2):
            raise ValueError("네 파트의 길이·샘플레이트·채널이 일치하지 않습니다.")
    decoded.unlink()

def import_parts(source: dict, output: Path, allow_pad: bool, ffmpeg: Path) -> None:
    import numpy as np
    import soundfile as sf
    frames = {}
    for i, path in enumerate(source["stems"]):
        if path:
            emit("importing", f"파트 변환 중: {STEMS[i]}", i / 4)
            target = output / f"{STEMS[i]}.flac"
            decode(Path(path), target, ffmpeg)
            frames[target] = sf.info(target).frames
    if not frames or min(frames.values()) == 0:
        raise ValueError("재생할 파트가 없거나 빈 파일입니다.")
    longest = max(frames.values())
    if len(set(frames.values())) != 1 and not allow_pad:
        raise ValueError("디코딩한 파트의 길이가 다릅니다. 가져오기에서 무음 채우기를 확인하세요.")
    for path, length in frames.items():
        if length == longest:
            continue
        temp = path.with_suffix(".padded.flac")
        with sf.SoundFile(path) as reader, sf.SoundFile(temp, mode="w", samplerate=44100, channels=2, format="FLAC", subtype="PCM_24") as writer:
            while True:
                chunk = reader.read(65536, dtype="float32", always_2d=True)
                if not len(chunk): break
                writer.write(chunk)
            remaining = longest - length
            silence = np.zeros((65536, 2), dtype=np.float32)
            while remaining:
                n = min(remaining, len(silence)); writer.write(silence[:n]); remaining -= n
        temp.replace(path)
    # Padding and length checks happen in lossless PCM before the single lossy encode.
    for path in frames:
        encode_mp3(path.with_suffix(".mp3"), longest, ffmpeg, source=path)
        path.unlink()
    if source.get("cover"):
        cover = Path(source["cover"])
        if cover.suffix.lower() not in {".png", ".jpg", ".jpeg"} or cover.stat().st_size > 10 * 1024 * 1024:
            raise ValueError("커버는 PNG·JPG 형식의 10MB 이하 파일이어야 합니다.")
        shutil.copyfile(cover, output / f"cover{cover.suffix.lower()}")

def youtube_video_id(url: str) -> str:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/")[0]
    elif host in {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}:
        parts = parsed.path.strip("/").split("/")
        video_id = parse_qs(parsed.query).get("v", [""])[0] if parsed.path == "/watch" else parts[1] if len(parts) == 2 and parts[0] in {"shorts", "embed", "live"} else ""
    else:
        video_id = ""
    if parsed.scheme not in {"http", "https"} or len(video_id) != 11 or not all(c in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in video_id):
        raise ValueError("올바른 유튜브 영상 링크를 입력하세요.")
    return video_id

def download_youtube(url: str, output: Path, ffmpeg: Path, cache_root: Path | None = None) -> Path:
    """A completion manifest is published last, outside the disposable job directory."""
    if cache_root is None:
        return download_youtube_uncached(url, output, ffmpeg)
    import soundfile as sf
    video_id = youtube_video_id(url)
    if cache_root.is_symlink() or cache_root.is_junction():
        raise ValueError("다운로드 보관 경로가 올바르지 않습니다.")
    cache_root.mkdir(parents=True, exist_ok=True)
    cache = cache_root / video_id
    if cache.is_symlink() or cache.is_junction() or cache.resolve().parent != cache_root.resolve():
        raise ValueError("다운로드 보관 경로가 올바르지 않습니다.")
    def digest(file: Path) -> dict:
        if file.is_symlink() or not file.is_file():
            raise ValueError("다운로드 보관 파일이 올바르지 않습니다.")
        with file.open("rb") as stream:
            return {"bytes": file.stat().st_size, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}
    valid = False
    try:
        record = json.loads((cache / "complete.json").read_text(encoding="utf-8"))
        names = record["files"]
        valid = record["videoId"] == video_id and {"source_audio.flac", "title.txt"} <= names.keys() and all(
            name in {"source_audio.flac", "title.txt", "cover.jpg", "cover.png", "cover.jpeg"} and digest(cache / name) == metadata
            for name, metadata in names.items())
        valid = valid and sf.info(cache / "source_audio.flac").frames > 0
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, AttributeError):
        valid = False
    if not valid:
        if cache.exists(): shutil.rmtree(cache)
        cache.mkdir()
        audio = download_youtube_uncached(url, cache, ffmpeg)
        if sf.info(audio).frames <= 0:
            raise ValueError("다운로드한 음원이 비어 있습니다.")
        names = {file.name: digest(file) for file in cache.iterdir() if file.name in {"source_audio.flac", "title.txt", "cover.jpg", "cover.png", "cover.jpeg"}}
        temporary = cache / "complete.json.tmp"
        temporary.write_text(json.dumps({"videoId": video_id, "files": names}, ensure_ascii=False), encoding="utf-8")
        temporary.replace(cache / "complete.json")
    else:
        emit("downloading", "보관한 음원을 준비하고 있습니다.")
    for name in names:
        if name != "source_audio.flac": shutil.copyfile(cache / name, output / name)
    # The native owner removes this cache only after library.json is committed.
    (output / ".youtube-cache-id").write_text(video_id, encoding="ascii")
    return cache / "source_audio.flac"

def download_youtube_uncached(url: str, output: Path, ffmpeg: Path) -> Path:
    import yt_dlp
    emit("downloading", "유튜브 정보를 확인하고 있습니다.")

    def hook(d):
        if d.get("status") == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            pct = (downloaded / total) if total > 0 else None
            mb = downloaded / (1024 * 1024)
            emit("downloading", f"음원 다운로드 중 ({mb:.1f}MB)", pct)
        elif d.get("status") == "finished":
            emit("downloading", "음원 변환 중...", 1.0)

    audio_stem = "source_audio"
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": str(output / f"{audio_stem}.%(ext)s"),
        "ffmpeg_location": str(ffmpeg.parent),
        "noplaylist": True,
        "writethumbnail": True,
        "quiet": True,
        "no_warnings": True,
        "progress_hooks": [hook],
        "postprocessors": [
            {"key": "FFmpegExtractAudio", "preferredcodec": "flac"},
            {"key": "FFmpegThumbnailsConvertor", "format": "jpg"},
        ],
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        title = (info.get("title") or "유튜브 음원").strip()

    (output / "title.txt").write_text(title, encoding="utf-8")

    thumb = output / f"{audio_stem}.jpg"
    if thumb.is_file() and thumb.stat().st_size <= 10 * 1024 * 1024:
        thumb.replace(output / "cover.jpg")
    else:
        for f in output.glob(f"{audio_stem}.*"):
            if f.suffix.lower() in [".jpg", ".jpeg", ".png"] and f.stat().st_size <= 10 * 1024 * 1024:
                f.replace(output / f"cover{f.suffix.lower()}")
                break
            elif f.suffix.lower() != ".flac":
                f.unlink(missing_ok=True)

    audio_path = output / f"{audio_stem}.flac"
    if not audio_path.is_file():
        raise ValueError("유튜브 음원을 변환하지 못했습니다.")
    return audio_path

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--request", type=Path, required=True)
    parser.add_argument("--models", type=Path, required=True)
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    request = json.loads(args.request.read_text(encoding="utf-8"))
    output = Path(request["output"])
    output.mkdir(parents=True, exist_ok=True)
    runtime = Path(__file__).resolve().parent
    ffmpeg = runtime / "ffmpeg.exe"
    if not ffmpeg.is_file():
        candidates = list((runtime.parent / ".tools/ffmpeg").glob("*/bin/ffmpeg.exe"))
        if candidates:
            ffmpeg = candidates[0]
    os.environ["PATH"] = str(ffmpeg.parent) + os.pathsep + str(runtime) + os.pathsep + os.environ.get("PATH", "")
    os.environ["NUMBA_CACHE_DIR"] = str(args.request.parent / "numba-cache")
    try:
        with contextlib.redirect_stdout(sys.stderr):
            if request["mode"] == "separate":
                separate(Path(request["source"]), output, args.models, ffmpeg)
            elif request["mode"] == "youtube":
                cache_root = Path(request["downloadCache"]) if request.get("downloadCache") else None
                source_audio = download_youtube(request["source"], output, ffmpeg, cache_root)
                separate(source_audio, output, args.models, ffmpeg)
                if cache_root is None: source_audio.unlink(missing_ok=True)
            elif request["mode"] == "import":
                import_parts(request["source"], output, request.get("allowPad", False), ffmpeg)
            else:
                raise ValueError("알 수 없는 작업 종류입니다.")
        emit("writing", "결과 검증을 완료했습니다.", 1.0)
        return 0
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        emit("failed", str(error))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
