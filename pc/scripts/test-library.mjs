import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'artifacts/app-tests');
const expected = JSON.parse(await fs.readFile(path.join(out, 'expected-restored.json'), 'utf8'));
let browser;
for (let attempt = 0; attempt < 30; attempt++) {
  try { browser = await chromium.connectOverCDP('http://127.0.0.1:9223'); break; }
  catch (error) { if (attempt === 29) throw error; await new Promise(resolve => setTimeout(resolve, 500)); }
}
const page = browser.contexts()[0].pages()[0];
await page.waitForSelector('#play');
const invoke = (command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
let view = await invoke('library_view');
assert.equal(view.selectedId, expected.id);
assert.deepEqual(view.tracks.find(t => t.id === expected.id).settings, expected.settings);
assert.equal((await invoke('playback_state')).playing, false);
const folder = path.join(root, 'artifacts/legacy-import/기타 폴더');
const files = ['vocal.wav', 'guitar.wav', 'cover.png'];
const original = await Promise.all(files.map(name => fs.readFile(path.join(folder, name))));
const preview = await invoke('preview_folder', { path: folder });
assert.equal(preview.fourthLabel, '기타'); assert.equal(preview.differentLengths, true);
assert.deepEqual(preview.stems.map(Boolean), [true, false, false, true]);
await assert.rejects(invoke('import_folder', { allowPad: false }));
await invoke('import_folder', { allowPad: true });
for (let i = 0; i < 200; i++) { view = await invoke('library_view'); if (!view.job.active) break; await page.waitForTimeout(100); }
assert.equal(view.job.stage, 'completed', view.job.detail);
const track = view.tracks.at(-1);
assert.equal(track.duration, 3); assert.equal(track.fourthLabel, '기타');
await page.locator(`button.track[data-id="${track.id}"]`).click();
await page.locator('.stem.unavailable').first().waitFor();
assert.equal(await page.locator('.stem.unavailable').count(), 2);
await page.waitForFunction(() => document.querySelector('#cover img')?.naturalWidth > 0);
const afterward = await Promise.all(files.map(name => fs.readFile(path.join(folder, name))));
for (let i = 0; i < original.length; i++) assert(original[i].equals(afterward[i]));
await page.screenshot({ path: path.join(out, 'legacy-import.png'), fullPage: true });
// Restore the long looping test track for profile and shutdown checks.
await page.locator(`button.track[data-id="${expected.id}"]`).click();
await page.locator(`button.track.selected[data-id="${expected.id}"]`).waitFor();
await fs.writeFile(path.join(out, 'library-results.json'), JSON.stringify({ passed: ['restart selected track restoration', 'settings restoration', 'paused startup', 'legacy guitar label', 'missing stems disabled', 'mismatched length requires confirmation', 'explicit silent padding', 'cover image access', 'source files preserved'] }, null, 2));
console.log('Restoration and legacy library checks passed');
await browser.close();
