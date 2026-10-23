"""Exercise the actual desktop executable's isolated native worker, without network."""
from pathlib import Path
import argparse
import hashlib
import json
import subprocess
import tempfile
import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--exe', type=Path, default=ROOT / 'src-tauri/target/debug/bandmixer-mk2.exe')
parser.add_argument('--resources', type=Path, default=ROOT / 'src-tauri')
args = parser.parse_args()
args.exe = args.exe.resolve()
args.resources = args.resources.resolve()
assert args.exe.is_file(), args.exe
ARTIFACTS = ROOT / 'artifacts'
ARTIFACTS.mkdir(exist_ok=True)

with tempfile.TemporaryDirectory(dir=ARTIFACTS, prefix='native-worker-한글-') as directory:
    base = Path(directory)
    frames = 44100
    t = np.arange(frames) / 44100
    samples = np.column_stack((.1*np.sin(2*np.pi*440*t), .08*np.sin(2*np.pi*660*t)))
    original = base / '원본 음원.wav'
    shorter = base / '짧은 파트.flac'
    sf.write(original, samples, 44100, subtype='PCM_24')
    sf.write(shorter, samples[:30000], 44100)
    original_hash = hashlib.sha256(original.read_bytes()).hexdigest()

    def worker(name, mode, source, success=True, **extra):
        out = base / name
        out.mkdir()
        request = base / f'{name}.json'
        request.write_text(json.dumps(dict(mode=mode, source=source, output=str(out), **extra)), encoding='utf-8')
        result = subprocess.run([str(args.exe), '--audio-worker', str(request), str(args.resources)], capture_output=True, timeout=120)
        assert (result.returncode == 0) == success, (result.returncode, result.stdout.decode('utf-8', errors='replace'), result.stderr)
        assert not list(out.rglob('*.wav')), out
        return out

    separated = worker('separated', 'separate', str(original))
    for stem in ['vocals','drums','bass','other']:
        info = sf.info(separated / f'{stem}.mp3')
        assert (info.frames,info.samplerate,info.channels)==(frames,44100,2),info
    assert len(list(separated.iterdir()))==4
    source = dict(stems=[str(original),str(shorter),None,None],cover=None)
    worker('reject-length', 'import', source, success=False, allowPad=False)
    imported = worker('padded', 'import', source, allowPad=True)
    assert sorted(p.name for p in imported.iterdir())==['drums.mp3','vocals.mp3']
    for file in imported.iterdir(): assert sf.info(file).frames==frames
    assert np.max(np.abs(sf.read(imported/'drums.mp3')[0][35000:]))<.005
    assert hashlib.sha256(original.read_bytes()).hexdigest()==original_hash

    cache_root = base / 'cache'
    cache = cache_root / 'abcdefghijk'
    cache.mkdir(parents=True)
    sf.write(cache/'source_audio.flac',samples,44100)
    (cache/'title.txt').write_text('캐시 제목',encoding='utf-8')
    files={p.name:dict(bytes=p.stat().st_size,sha256=hashlib.sha256(p.read_bytes()).hexdigest()) for p in cache.iterdir()}
    (cache/'complete.json').write_text(json.dumps(dict(videoId='abcdefghijk',files=files)),encoding='utf-8')
    cached = worker('cached-youtube', 'youtube', 'https://youtu.be/abcdefghijk',downloadCache=str(cache_root))
    assert (cached/'.youtube-cache-id').read_text()=='abcdefghijk'
    assert (cached/'title.txt').read_text(encoding='utf-8')=='캐시 제목'
    assert (cache/'complete.json').is_file(), 'Worker must not delete cache before library commit'
    worker('bad-url','youtube','https://example.com/watch?v=abcdefghijk',success=False,downloadCache=str(cache_root))
    # Exercise the real downloader flags against a local HTTP fixture, without YouTube/network access.
    import functools
    import http.server
    import threading
    class FixtureHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *args): pass
    server = http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(FixtureHandler,directory=str(base)))
    thread = threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    downloaded = base/'downloaded.flac'
    try:
        runtime = args.resources/'resources/runtime'
        result = subprocess.run([str(runtime/'yt-dlp.exe'),'--ignore-config','--encoding','utf-8','--no-playlist',
            '--no-simulate','--quiet','--progress','--newline','--progress-template','download:bandmixer-progress:%(progress)j',
            '-x','--audio-format','flac','--ffmpeg-location',str(runtime),'--print','after_move:title',
            '-o',str(downloaded),f'http://127.0.0.1:{server.server_port}/cache/abcdefghijk/source_audio.flac'],capture_output=True,timeout=45)
        assert result.returncode==0,(result.stdout,result.stderr)
        assert sf.info(downloaded).frames==frames
        assert b'bandmixer-progress:' in result.stdout+result.stderr
    finally:
        server.shutdown(); server.server_close(); thread.join()
    # Cancellation boundary: the parent can kill this entire worker process during inference.
    long_input = base/'long.flac'
    sf.write(long_input,np.tile(samples,(12,1)),44100)
    out = base/'cancelled'; out.mkdir()
    request=base/'cancelled.json'
    request.write_text(json.dumps(dict(mode='separate',source=str(long_input),output=str(out))))
    process=subprocess.Popen([str(args.exe),'--audio-worker',str(request),str(args.resources)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    try:
        while True:
            line=process.stdout.readline()
            assert line, 'Worker ended before cancellation point'
            if json.loads(line).get('stage')=='separating': break
        process.kill(); process.wait(timeout=10)
        assert process.returncode!=0
    finally:
        if process.poll() is None: process.kill(); process.wait()
print('PASS: native separation, MP3 frame/sync format, Unicode paths, allowPad, originals, cache reuse, URL scope and worker termination')
