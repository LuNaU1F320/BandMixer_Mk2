const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const calls = [];
let ready;
let pickCover;
let viewportContent = 'width=device-width, initial-scale=1.0';
let viewportWrites = 0;
const viewport = {getAttribute: () => viewportContent, setAttribute: (name, content) => {assert.equal(name, 'content'); viewportContent = content; viewportWrites++;}};
const root = {clientWidth: 1112};
const frames = new Map();
let frameID = 0;
const window = {innerWidth: 1112, requestAnimationFrame: fn => {frames.set(++frameID, fn); return frameID;}, cancelAnimationFrame: id => frames.delete(id), webkit: {messageHandlers: {bandMixer: {postMessage: x => calls.push(x)}}}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Resources/Bridge.js'), 'utf8'), {
  window, document: {documentElement: root, querySelector: selector => {assert.equal(selector, 'meta[name="viewport"]'); return viewport;}, addEventListener: (name, fn) => {assert.equal(name, 'DOMContentLoaded'); ready = fn;},
    createElement: () => ({}), head: {appendChild() {}},
    getElementById: id => {assert.equal(id, 'cover'); return {addEventListener: (event, fn) => {assert.equal(event, 'click'); pickCover = fn;}};}}
});
assert.deepEqual(JSON.parse(window.AndroidBridge.getLibraryView()).tracks, []);
let delivered;
window.onLibraryViewUpdate = value => {delivered = value;};
const view = {tracks: [{id: 'song'}], selectedId: 'song'};
window.__bandmixerReceive('onLibraryViewUpdate', view);
assert.equal(delivered, view);
assert.equal(JSON.parse(window.AndroidBridge.getLibraryView()).selectedId, 'song');
window.AndroidBridge.setLoopRange('song', 2, 4, true);
assert.equal(calls[0].command, 'setLoopRange');
assert.equal(JSON.stringify(calls[0].args), '["song",2,4,true]');
assert.equal(window.AndroidBridge.supportsYoutubeQueue, true);
assert.equal(window.AndroidBridge.keepsLibraryOpenOnSelection, true);
window.AndroidBridge.removeQueuedYouTube('waiting');
assert.equal(calls.at(-1).command, 'removeQueuedYouTube');
window.AndroidBridge.resumeYouTubeQueue();
assert.equal(calls.at(-1).command, 'resumeYouTubeQueue');
window.AndroidBridge.retryQueuedYouTube('failed');
assert.equal(calls.at(-1).command, 'retryQueuedYouTube');
assert(Object.isFrozen(window.AndroidBridge));
let invoked = false;
window.arbitraryCallback = () => {invoked = true;};
window.__bandmixerReceive('arbitraryCallback', {});
assert.equal(invoked, false);
ready(); assert.equal(calls.at(-1).command, 'ready');
pickCover();
assert.equal(calls.at(-1).command, 'pickCover');
assert.equal(JSON.stringify(calls.at(-1).args), '["song"]');
window.__bandmixerReceive('onLibraryViewUpdate', {tracks: [], selectedId: null});
const count = calls.length; pickCover(); assert.equal(calls.length, count);
// Healthy pages are untouched. A stale portrait viewport is repaired to host width.
assert.equal(window.__bandmixerSyncViewport(1112), false);
assert.equal(viewportWrites, 0);
window.innerWidth = 834; root.clientWidth = 834;
assert.equal(window.__bandmixerSyncViewport(1112), true);
assert.match(viewportContent, /^width=1112,/);
assert.match(viewportContent, /viewport-fit=cover/);
window.innerWidth = 1112; root.clientWidth = 1112;
const repairedWrites = viewportWrites;
assert.equal(window.__bandmixerSyncViewport(1112), false, 'bounded retry does not rewrite unchanged meta');
assert.equal(viewportWrites, repairedWrites);
// A later resume in the same orientation must trigger recovery again.
window.innerWidth = 834; root.clientWidth = 834;
assert.equal(window.__bandmixerSyncViewport(1112), true);
assert.match(viewportContent, /^width=device-width,/);
const restoreFrame = frames.get(frameID); frames.delete(frameID); restoreFrame();
assert.match(viewportContent, /^width=1112,/);
assert.equal(window.__bandmixerSyncViewport(1112), true);
const staleFrameID = frameID;
// Once repaired, rotations and split view track the actual host, not cached device size.
window.innerWidth = 600; root.clientWidth = 600;
assert.equal(window.__bandmixerSyncViewport(600), true);
assert.match(viewportContent, /^width=600,/);
assert.equal(frames.has(staleFrameID), false, 'new host width cancels stale frame restoration');
for (const width of [0, -1, NaN, Infinity]) assert.equal(window.__bandmixerSyncViewport(width), false);
assert.equal(JSON.parse(window.AndroidBridge.getLibraryView()).selectedId, null, 'viewport repair preserves bridge state');
console.log('PASS iOS viewport mismatch recovery / healthy no-op / retry / split view / invalid bounds');
console.log('PASS iOS bridge startup/cache/commands/callback allowlist');
// Keep the existing CI entry point responsible for the iOS-only presentation checks.
require('./test_presentation.cjs');
