import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkPatchNotes(root) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const tauri = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8')).version;
  if (!version || version !== tauri) throw new Error('PC package.json / Tauri 버전이 일치하지 않습니다.');
  const notes = fs.readFileSync(path.join(root, 'PATCH_NOTES.md'), 'utf8');
  const heading = `## ${version} — `;
  if (notes.split(/\r?\n/).filter(line => line.startsWith(heading)).length !== 1) {
    throw new Error(`PC 패치 노트 항목을 정확히 하나 작성하세요: ${heading}`);
  }
  return version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`PC patch notes verified: ${checkPatchNotes(path.resolve(fileURLToPath(new URL('..', import.meta.url))))}`);
}
