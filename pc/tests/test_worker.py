import importlib.util
from pathlib import Path
import tempfile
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
            self.assertEqual(sf.info(output / "vocals.flac").subtype, "PCM_24")
            self.assertEqual(sf.info(output / "drums.flac").frames, 5000)
            values, _ = sf.read(output / "drums.flac"); np.testing.assert_allclose(values[:4000], .2, atol=1e-5); np.testing.assert_array_equal(values[4000:], 0)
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

    def test_separation_uses_flac_for_intermediate_and_all_stems(self):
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
            self.assertEqual(sorted(p.name for p in output.iterdir()), sorted(f"{stem}.flac" for stem in worker.STEMS))
            for part in output.iterdir():
                info = sf.info(part)
                self.assertEqual((info.frames, info.channels, info.samplerate, info.subtype), (5000, 2, 44100, "PCM_24"))
            self.assertEqual(source.read_bytes(), original)

if __name__ == "__main__": unittest.main()
