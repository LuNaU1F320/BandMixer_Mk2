import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPatchNotes } from './check-patch-notes.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bandmixer-patch-notes-'));
try {
  fs.mkdirSync(path.join(root, 'src-tauri'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({version: '1.2.3'}));
  const config = path.join(root, 'src-tauri/tauri.conf.json');
  const notes = path.join(root, 'PATCH_NOTES.md');
  fs.writeFileSync(config, JSON.stringify({version: '1.2.3'}));
  assert.throws(() => checkPatchNotes(root));
  fs.writeFileSync(notes, '## 미배포 변경\n## 1.2.3 — 이전 기록\n');
  assert.equal(checkPatchNotes(root), '1.2.3');
  fs.appendFileSync(notes, '## 1.2.3 — 중복\n');
  assert.throws(() => checkPatchNotes(root), /정확히 하나/);
  fs.writeFileSync(notes, '## 1.2.2 — 다른 버전\n');
  assert.throws(() => checkPatchNotes(root), /정확히 하나/);
  fs.writeFileSync(config, JSON.stringify({version: '1.2.4'}));
  assert.throws(() => checkPatchNotes(root), /일치하지/);
  console.log('PASS PC patch notes: valid / missing / duplicate / mismatched versions');
} finally {
  if (path.dirname(root) !== fs.realpathSync(os.tmpdir())) throw new Error('Unexpected test directory');
  fs.rmSync(root, {recursive: true});
}
