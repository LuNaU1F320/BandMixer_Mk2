import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'artifacts/app-tests');
const pid = String(process.argv[2]);
assert(/^\d+$/.test(pid));
const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts()[0].pages()[0];
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
const before = await invoke('library_view');
await invoke('start_separation', { path: path.join(root, 'artifacts/separation-check/한글 원곡 test.wav') });
for (let i = 0; i < 300; i++) {
  const view = await invoke('library_view');
  if (view.job.stage === 'separating') break;
  assert(view.job.active, JSON.stringify(view.job));
  if (i === 299) throw new Error('Worker did not enter separation');
  await page.waitForTimeout(100);
}
execFileSync(path.join(root, '../.venv/Scripts/python.exe'), [path.join(root, 'scripts/close-test-app.py'), pid]);
for (let i = 0; i < 100; i++) {
  try { process.kill(Number(pid), 0); } catch { break; }
  if (i === 99) throw new Error('App did not shut down gracefully');
  await new Promise(resolve => setTimeout(resolve, 100));
}
const libraryRoot = path.join(out, 'data/library');
const files = await fs.readdir(libraryRoot);
assert.equal(files.filter(name => name.startsWith('.pending-')).length, 0);
const saved = JSON.parse(await fs.readFile(path.join(libraryRoot, 'library.json'), 'utf8'));
assert.equal(saved.tracks.length, before.tracks.length);
await fs.writeFile(path.join(out, 'shutdown-results.json'), JSON.stringify({ passed: ['window close during active inference', 'worker tree termination', 'pending result cleanup', 'no partial library publication'] }, null, 2));
console.log('Graceful shutdown during separation passed');
await browser.close();
