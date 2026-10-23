import importlib.util
from pathlib import Path
import tempfile
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("worker", ROOT / "separation/worker.py")
worker = importlib.util.module_from_spec(spec); spec.loader.exec_module(worker)
FFMPEG = ROOT / "src-tauri/resources/runtime/ffmpeg.exe"

class ImportTests(unittest.TestCase):
    def test_youtube_cache_survives_failed_work_and_reuses_without_network(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            root = Path(temp); cache = root / ".downloads"
            first = root / "job1"; first.mkdir()
            def download(url, output, ffmpeg):
                sf.write(output / "source_audio.flac", np.zeros((5000, 2)), 44100)
                (output / "title.txt").write_text("보관한 곡", encoding="utf-8")
                (output / "cover.jpg").write_bytes(b"cover")
                return output / "source_audio.flac"
            url = "https://youtu.be/abcdefghijk"
            with patch.object(worker, "download_youtube_uncached", side_effect=download) as network:
                source = worker.download_youtube(url, first, FFMPEG, cache)
                self.assertEqual(network.call_count, 1)
                self.assertEqual(source.parent, cache / "abcdefghijk")
            # Simulate the native owner's failure/cancellation cleanup and a restarted job.
            import shutil
            self.assertEqual(first.resolve().parent, root.resolve())
            shutil.rmtree(first)
            second = root / "job2"; second.mkdir()
            # A new interpreter has no in-memory state from the first download.
            child = """import runpy, sys
from pathlib import Path
from unittest.mock import patch
module = runpy.run_path(sys.argv[1])
download = module['download_youtube']
with patch.dict(download.__globals__, download_youtube_uncached=lambda *args: (_ for _ in ()).throw(AssertionError('network used'))):
    download('https://youtu.be/abcdefghijk', Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]))
"""
            subprocess.run([sys.executable, "-c", child, str(ROOT / "separation/worker.py"), str(second), str(FFMPEG), str(cache)], check=True, capture_output=True)
            self.assertEqual((second / "title.txt").read_text(encoding="utf-8"), "보관한 곡")
            self.assertEqual((second / "cover.jpg").read_bytes(), b"cover")
            self.assertEqual((second / ".youtube-cache-id").read_text(), "abcdefghijk")
            # An incomplete or altered download must never be reused.
            for damage in ("manifest", "size", "hash"):
                with self.subTest(damage=damage):
                    if damage == "manifest": (source.parent / "complete.json").unlink()
                    elif damage == "size": source.write_bytes(b"partial")
                    else:
                        content = bytearray(source.read_bytes()); content[-1] ^= 1; source.write_bytes(content)
                    with patch.object(worker, "download_youtube_uncached", side_effect=download) as network:
                        worker.download_youtube(url, second, FFMPEG, cache)
                        self.assertEqual(network.call_count, 1)
                    self.assertEqual(sf.info(source).frames, 5000)

    def test_partial_youtube_download_is_not_marked_complete(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            root = Path(temp); output = root / "out"; output.mkdir(); cache = root / "cache"
            def interrupt(url, directory, ffmpeg):
                (directory / "source_audio.flac.part").write_bytes(b"partial")
                raise InterruptedError("cancelled")
            with patch.object(worker, "download_youtube_uncached", side_effect=interrupt):
                with self.assertRaises(InterruptedError): worker.download_youtube("https://youtu.be/abcdefghijk", output, FFMPEG, cache)
            self.assertFalse((cache / "abcdefghijk/complete.json").exists())

    def test_youtube_ids_reject_other_hosts_and_path_traversal(self):
        for url in ("https://example.com/watch?v=abcdefghijk", "https://youtu.be/../bad", "https://youtube.com/watch?v=short"):
            with self.assertRaises(ValueError): worker.youtube_video_id(url)
        self.assertEqual(worker.youtube_video_id("https://www.youtube.com/watch?v=abcdefghijk&list=ignored"), "abcdefghijk")

    def test_alignment_requires_explicit_padding_and_preserves_original(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            temp = Path(temp); source = temp / "한글 원본"; source.mkdir(); output = temp / "out"; output.mkdir()
            long = source / "vocal.wav"; short = source / "drum.wav"
            sf.write(long, np.ones((5000, 2), dtype=np.float32) * .1, 44100, subtype="FLOAT")
            sf.write(short, np.ones((4000, 2), dtype=np.float32) * .2, 44100, subtype="FLOAT")
            originals = [long.read_bytes(), short.read_bytes()]
            data = {"stems": [str(long), str(short), None, None], "cover": None}
            with self.assertRaises(ValueError): worker.import_parts(data, output, False, FFMPEG)
            worker.import_parts(data, output, True, FFMPEG)
            self.assertFalse(list(output.rglob("*.wav")))
            self.assertEqual(sorted(p.name for p in output.iterdir()), ["drums.mp3", "vocals.mp3"])
            self.assertEqual(sf.info(output / "drums.mp3").frames, 5000)
            values, _ = sf.read(output / "drums.mp3"); self.assertLess(abs(np.mean(values[300:3500]) - .19), .02); self.assertLess(np.max(np.abs(values[4600:])), .005)
            self.assertEqual(originals, [long.read_bytes(), short.read_bytes()])

    def test_corrupt_source_fails(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            temp = Path(temp); source = temp / "broken.mp3"; source.write_bytes(b"broken")
            with self.assertRaises(ValueError): worker.decode(source, temp / "out.flac", FFMPEG)

    def test_missing_source_fails(self):
        with self.assertRaises(ValueError): worker.decode(ROOT / "missing.wav", ROOT / "artifacts/missing.flac", FFMPEG)

    def test_youtube_download_requests_flac_and_preserves_audio_without_thumbnail(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            output = Path(temp)
            for thumbnail in (False, True):
                with self.subTest(thumbnail=thumbnail), patch("yt_dlp.YoutubeDL") as downloader:
                    def extract(url, download):
                        sf.write(output / "source_audio.flac", np.zeros((100, 2)), 44100, subtype="PCM_24")
                        if thumbnail:
                            (output / "source_audio.jpg").write_bytes(b"thumbnail")
                        return {"title": "테스트 음원"}
                    downloader.return_value.__enter__.return_value.extract_info.side_effect = extract
                    source = worker.download_youtube("https://www.youtube.com/watch?v=test", output, FFMPEG)
                    options = downloader.call_args.args[0]
                    self.assertEqual(options["postprocessors"][0]["preferredcodec"], "flac")
                    self.assertEqual(source, output / "source_audio.flac")
                    self.assertEqual(sf.info(source).frames, 100)
                    self.assertFalse(list(output.rglob("*.wav")))
                    if thumbnail:
                        self.assertTrue((output / "cover.jpg").is_file())

    def test_separation_uses_lossless_intermediate_and_mp3_stems(self):
        with tempfile.TemporaryDirectory(dir=ROOT / "artifacts") as temp:
            temp = Path(temp); output = temp / "out"; output.mkdir()
            source = temp / "original.flac"
            samples = np.full((5000, 2), .1, dtype=np.float32)
            sf.write(source, samples, 44100, subtype="PCM_24")
            original = source.read_bytes()
            test = self
            class FakeSeparator:
                def __init__(self, **options):
                    test.assertEqual(options["output_format"], "FLAC")
                    self.model_instance = SimpleNamespace()
                def load_model(self, model):
                    pass
                def separate(self, decoded, custom_output_names):
                    test.assertEqual(Path(decoded).suffix, ".flac")
                    test.assertEqual(sf.info(decoded).subtype, "PCM_24")
                    for stem in custom_output_names.values():
                        self.model_instance.write_audio(f"{stem}.flac", samples)
            with patch("audio_separator.separator.Separator", FakeSeparator), patch.object(worker.socket, "socket"), patch.object(worker.socket, "create_connection"):
                worker.separate(source, output, temp, FFMPEG)
            self.assertEqual(sorted(p.name for p in output.iterdir()), sorted(f"{stem}.mp3" for stem in worker.STEMS))
            for part in output.iterdir():
                info = sf.info(part)
                self.assertEqual((info.frames, info.channels, info.samplerate), (5000, 2, 44100))
            self.assertEqual(source.read_bytes(), original)

if __name__ == "__main__": unittest.main()
