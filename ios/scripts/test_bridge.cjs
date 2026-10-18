const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const calls = [];
let ready;
const window = {webkit: {messageHandlers: {bandMixer: {postMessage: x => calls.push(x)}}}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Resources/Bridge.js'), 'utf8'), {
  window, document: {addEventListener: (name, fn) => {assert.equal(name, 'DOMContentLoaded'); ready = fn;},
    createElement: () => ({}), head: {appendChild() {}}}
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
assert(Object.isFrozen(window.AndroidBridge));
let invoked = false;
window.arbitraryCallback = () => {invoked = true;};
window.__bandmixerReceive('arbitraryCallback', {});
assert.equal(invoked, false);
ready(); assert.equal(calls.at(-1).command, 'ready');
console.log('PASS iOS bridge startup/cache/commands/callback allowlist');
