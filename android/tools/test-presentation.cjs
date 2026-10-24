const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../app/src/main/assets/web/android-presentation.js'), 'utf8');
const events = {}, calls = [], coverEvents = {};
const subtitle = {textContent:'4파트 · 4:00', hidden:false};
let observer;
const window = {AndroidNative: {
  getCapabilities: () => '{"supportsYoutubeQueue":true,"keepsLibraryOpenOnSelection":true}',
  getLibraryView: () => '{"selectedId":"track-id"}',
  startYoutubeSeparation: text => calls.push(['enqueue',text]),
  retryQueuedYouTube: id => calls.push(['retry',id]),
  pickCover: id => calls.push(['cover',id])
}};
vm.runInNewContext(source, {window, document:{
  addEventListener(name, callback) {(events[name] ??= []).push(callback);},
  getElementById(id) {return id === 'cover' ? {addEventListener(name,callback) {coverEvents[name]=callback;}} : subtitle;},
  createElement() {return {};}, head:{appendChild(link) {assert.equal(link.href,'./android-layout.css');}}
}, MutationObserver:class {constructor(callback) {observer=callback;} observe() {}}});
assert.equal(window.AndroidBridge.supportsYoutubeQueue,true);
assert.equal(window.AndroidBridge.keepsLibraryOpenOnSelection,true);
assert(Object.isFrozen(window.AndroidBridge));
window.AndroidBridge.startYoutubeSeparation('one\ntwo'); window.AndroidBridge.retryQueuedYouTube('failed-id');
events.DOMContentLoaded.forEach(fn=>fn()); coverEvents.click();
assert.deepEqual(calls,[['enqueue','one\ntwo'],['retry','failed-id'],['cover','track-id']]);
assert(subtitle.hidden); subtitle.textContent='음원을 준비하고 있습니다…'; observer(); assert(!subtitle.hidden);
for(const event of ['contextmenu','selectstart','dragstart']) for(const editable of [false,true]) {
  let prevented=false;
  events[event].forEach(fn=>fn({target:{closest:()=>editable},preventDefault(){prevented=true;}}));
  assert.equal(prevented,!editable);
}
// The shared HTML is also staged for iOS; the Android adapter must be inert there.
vm.runInNewContext(source,{window:{AndroidBridge:Object.freeze({ios:true})}});
const html=fs.readFileSync(path.join(__dirname,'../app/src/main/assets/web/index.html'),'utf8');
assert(html.indexOf('android-presentation.js') < html.indexOf('./app.js'));
console.log('PASS Android capabilities/native forwarding/cover/selection/editing/subtitle/iOS no-op');
