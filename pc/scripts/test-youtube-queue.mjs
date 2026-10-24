// Actual debug Tauri IPC + WebView2. Uses cached synthetic audio, never YouTube.
// Build first: npm run build; cargo build --features custom-protocol.
import { createRequire } from 'node:module';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'artifacts', `queue-tests-${Date.now()}`);
const data = path.join(out, 'data'), library = path.join(data, 'library');
await fs.mkdir(library, { recursive: true });
const audio = path.join(out, 'synthetic.flac');
execFileSync(path.join(root, 'src-tauri/resources/runtime/ffmpeg.exe'), ['-v', 'error', '-f', 'lavfi', '-i',
  'sine=frequency=440:sample_rate=44100', '-t', '2', '-ac', '2', '-c:a', 'flac', audio]);
const videoIDs = ['abcdefghijk', '12345678901', 'mnopqrs1234', '09876543210', 'zyxwvutsrqp', '11223344556', '66554433221'];
for (const videoID of videoIDs) {
  const cache = path.join(library, '.downloads', videoID); await fs.mkdir(cache, { recursive: true });
  await fs.copyFile(audio, path.join(cache, 'source_audio.flac'));
  await fs.writeFile(path.join(cache, 'title.txt'), `테스트 ${videoID}`);
  const files = {};
  for (const name of ['source_audio.flac', 'title.txt']) {
    const bytes = await fs.readFile(path.join(cache, name));
    files[name] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  await fs.writeFile(path.join(cache, 'complete.json'), JSON.stringify({ videoId: videoID, files }));
}
const item = video => ({ id: randomUUID(), url: `https://youtu.be/${video}`, title: video, state: 'waiting', detail: '' });
const first = item(videoIDs[0]), second = item(videoIDs[1]);
await fs.writeFile(path.join(library, 'youtube-queue.json'), JSON.stringify({ items: [first, second], paused: false }));
// Deterministic first-job storage failure, rather than an external network failure.
const blocked = path.join(library, `.pending-${first.id}`); await fs.writeFile(blocked, 'test-owned blocker');
let process, browser, page;
const errors = [];
async function open() {
  const log = openSync(path.join(out, `app-${Date.now()}.log`), 'w');
  process = spawn(path.join(root, 'src-tauri/target/debug/bandmixer-mk2.exe'), [], { windowsHide: true, stdio: ['ignore', log, log],
    env: { ...globalThis.process.env, BANDMIXER_TEST_DATA_DIR: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9223' } });
  closeSync(log);
  console.log('Validation app', process.pid, out);
  const deadline = Date.now() + 30000;
  while (true) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9223'); break; }
    catch (error) { if (Date.now() > deadline || process.exitCode !== null) throw error; await new Promise(r => setTimeout(r, 200)); }
  }
  page = browser.contexts()[0].pages()[0]; page.on('pageerror', e => errors.push(String(e)));
  await page.waitForSelector('#add-youtube');
  // Refuse to operate if this port belongs to another validation/app instance.
  assert.equal(path.resolve((await invoke('library_view')).root).toLowerCase(), library.toLowerCase());
}
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
async function waitFor(predicate, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const view = await invoke('library_view');
    assert(view.queue.items.filter(i => i.state === 'running').length <= 1);
    if (predicate(view)) return view;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${JSON.stringify(await invoke('library_view'))}`);
}
async function close() {
  if (!process || process.exitCode !== null) return;
  execFileSync(path.join(root, '../.venv/Scripts/python.exe'), [path.join(root, 'scripts/close-test-app.py'), String(process.pid)]);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('App did not exit')), 15000);
    process.once('exit', () => { clearTimeout(timeout); resolve(); });
    if (process.exitCode !== null) { clearTimeout(timeout); resolve(); }
  });
  await browser?.close(); browser = null;
}
try {
  await open();
  let view = await invoke('library_view');
  assert(!view.job.active && view.queue.paused, 'Restore must require explicit resume');
  await invoke('resume_youtube_queue');
  await waitFor(v => v.queue.items.find(i => i.id === second.id)?.state === 'running');
  await assert.rejects(invoke('start_separation', { path: audio }));
  await page.locator('#add-youtube').click();
  await page.locator('#youtube-url').fill(`https://youtu.be/${videoIDs[2]}\nhttps://evil.example/invalid`);
  await page.locator('#youtube-confirm').click();
  await page.waitForSelector('#youtube-error:not([hidden])');
  assert.equal((await invoke('library_view')).queue.items.length, 2, 'Atomic validation');
  assert((await page.locator('#youtube-url').inputValue()).includes('evil.example'), 'Retain rejected input');
  await page.locator('#youtube-url').fill(`https://youtu.be/${videoIDs[2]}`);
  await page.locator('#youtube-confirm').click();
  view = await waitFor(v => !v.job.active && v.queue.items.length === 3);
  assert.equal(view.queue.items[0].state, 'failed');
  assert.deepEqual(view.queue.items.slice(1).map(i => i.state), ['complete', 'complete']);
  assert.equal(view.tracks.length, 2);
  assert.deepEqual(view.tracks.map(t => t.title), [`테스트 ${videoIDs[1]}`, `테스트 ${videoIDs[2]}`]);
  await fs.unlink(blocked);
  await invoke('retry_queued_youtube', { id: first.id });
  view = await waitFor(v => !v.job.active);
  assert.equal(view.queue.items.find(i => i.id === first.id).state, 'complete');
  assert.equal(view.tracks.filter(t => t.id === first.id).length, 1);
  await invoke('start_youtube_separation', { url: `https://youtu.be/${videoIDs[3]}\nhttps://youtu.be/${videoIDs[4]}` });
  await waitFor(v => v.job.stage === 'separating');
  await page.locator('#cancel').click();
  view = await waitFor(v => !v.job.active);
  assert(view.queue.paused);
  assert.deepEqual(view.queue.items.map(i => i.state), ['cancelled', 'waiting']);
  const cancelled = view.queue.items[0].id, waiting = view.queue.items[1].id;
  assert.equal(view.tracks.length, 3);
  await page.screenshot({ path: path.join(out, 'cancelled.png') });
  await close(); await open();
  view = await invoke('library_view');
  assert(!view.job.active && view.queue.paused);
  assert.deepEqual(view.queue.items.map(i => i.state), ['cancelled', 'waiting']);
  await page.locator(`button[data-queue-id="${cancelled}"][data-queue-action="remove_queued_youtube"]`).click();
  await waitFor(v => !v.queue.items.some(i => i.id === cancelled));
  await page.locator('#queue-resume').click();
  view = await waitFor(v => !v.job.active && v.queue.items.find(i => i.id === waiting)?.state === 'complete');
  assert.equal(view.tracks.length, 4);
  assert.equal(view.tracks.filter(t => t.id === waiting).length, 1);
  await invoke('start_youtube_separation', { url: `https://youtu.be/${videoIDs[5]}\nhttps://youtu.be/${videoIDs[6]}` });
  await waitFor(v => v.job.stage === 'separating');
  await close(); await open();
  view = await invoke('library_view');
  assert(!view.job.active && view.queue.paused);
  assert.deepEqual(view.queue.items.map(i => i.state), ['cancelled', 'waiting']);
  assert.equal(view.tracks.length, 4, 'Close must not publish partial output');
  assert.deepEqual(errors, []);
  const entries = await fs.readdir(library);
  assert(!entries.some(name => name.startsWith('.pending-')));
  const report = { passed: ['actual Tauri IPC and WebView2 UI', 'restart pauses waiting queue', 'FIFO and single worker',
    'append during processing', 'atomic multi-link validation and retained input', 'failure continues to next', 'retry with stable library ID',
    'cancel pauses remaining queue', 'restart restore', 'remove and resume UI', 'window close during inference and restore', 'no partial output publication'], tracks: view.tracks.length, errors };
  await fs.writeFile(path.join(out, 'results.json'), JSON.stringify(report, null, 2));
  console.log('PASS', out, report);
} catch (error) { console.error('Queue test failed:', error); throw error; }
finally { await close(); }
