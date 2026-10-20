// Callback and bridge regression checks, without adding runtime dependencies.
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const assert = require('node:assert/strict');
class Element {
  constructor() {
    this.hidden = false; this.disabled = true; this.value = ''; this.children = []; this.events = {};
    this.style = {setProperty(key, value) {this[key] = value;}}; this.dataset = {};
    this.classList = {toggle() {}, add() {}, remove() {}, contains() {return false;}};
  }
  append(...items) {this.children.push(...items);}
  appendChild(item) {this.children.push(item);}
  replaceChildren(...items) {this.children = items;}
  addEventListener(type, fn) {this.events[type] = fn;}
  dispatchEvent(event) {this.events[event.type]?.(event);}
  setPointerCapture() {}
  setAttribute(key, value) {this[key] = value;}
  removeAttribute(key) {delete this[key];}
  querySelectorAll() {return [];}
  querySelector() {return null;}
  getBoundingClientRect() {return {left: 0, width: 200};}
  focus() {}
}
const elements = new Map();
const element = id => {if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id);};
const empty = {tracks: [], selectedId: null, job: {}, masterVolume: 1};
const calls = [];
const previews = [];
const loopCalls = [];
const trackSelections = [];
const seeks = [];
const documentEvents = {};
const windowEvents = {};
const timers = new Map();
const timerDelays = new Map();
let timerId = 0;
const window = {addEventListener(type, fn) {(windowEvents[type] ??= []).push(fn);}, removeEventListener(type, fn) {windowEvents[type] = (windowEvents[type] || []).filter(item => item !== fn);}, AndroidBridge: {
  getLibraryView: () => JSON.stringify(empty), selectTrack: id => trackSelections.push(id), setSettings: (...args) => calls.push(args),
  previewStemGain: (...args) => previews.push(args),
  setLoopRange: (...args) => loopCalls.push(args), seek: seconds => seeks.push(seconds),
  convertTrackToFlac: id => calls.push(['convert', id]), renameTrack() {}
}};
runInNewContext(readFileSync(require('node:path').join(__dirname, '../app/src/main/assets/web/app.js'), 'utf8'), {
  window, document: {addEventListener: (name, fn) => {documentEvents[name] = fn;}, getElementById: element, querySelectorAll: () => [], createElement: () => new Element(), documentElement: new Element()},
  localStorage: {getItem() {}, setItem() {}}, console,
  setTimeout: (fn, delay) => {timers.set(++timerId, fn); timerDelays.set(timerId, delay); return timerId;}, clearTimeout: id => timers.delete(id), confirm: () => true,
  alert() {}, requestAnimationFrame: fn => fn(), Event: class {constructor(type) {this.type = type;}},
});
const track = {id: 'test-id', title: '한글_곡 이름', duration: 5, stems: ['test/vocals.wav'], cover: 'test/cover.jpg', settings: {gains: [1,1,1,1], muted: [false,false,false,false], speed: 1}};
window.onLibraryViewUpdate({...empty, tracks: [track], selectedId: track.id, coverPath: 'https://appassets.androidplatform.net/local-library/test/cover.jpg'});
assert.equal(element('title').textContent, track.title);
assert.equal(element('track-count').textContent, '1');
element('tracks').children[0].events.click();
assert.deepEqual(trackSelections, [track.id], 'one library click sends exactly one selectTrack command');
const layout = element('layout'), originalAdd = layout.classList.add;
let sidebarClosures = 0;
layout.classList.add = name => {if (name === 'sidebar-collapsed') sidebarClosures++;};
window.AndroidBridge.keepsLibraryOpenOnSelection = true;
element('tracks').children[0].events.click();
assert.equal(sidebarClosures, 0, 'iOS song selection must retain the library');
window.AndroidBridge.keepsLibraryOpenOnSelection = false;
element('tracks').children[0].events.click();
assert.equal(sidebarClosures, 1, 'Android keeps its existing selection close behavior');
layout.classList.add = originalAdd;
// Match a native range input: assigning a value before increasing max clamps it permanently.
let seekValue = '0'; element('seek').max = '1';
Object.defineProperty(element('seek'), 'value', {get: () => seekValue, set: value => {seekValue = String(Math.min(Number(element('seek').max), Math.max(0, Number(value))));}});
window.onPlaybackStateChange({ready:true, playing:true, duration:5, position:4});
assert.equal(element('seek').value, '4', 'duration must be set before position');
const seekCount = seeks.length;
element('seek').events.touchstart();
window.onPlaybackStateChange({ready:true, playing:true, duration:5, position:2});
assert.equal(element('seek').value, '4', 'native polling must not overwrite a drag');
for (const fn of windowEvents.pointercancel) fn();
window.onPlaybackStateChange({ready:true, playing:true, duration:5, position:3});
assert.equal(element('seek').value, '3', 'cancelled touch must release the timeline');
assert.equal(seeks.length, seekCount, 'cancelling a gesture must not seek');
element('seek').events.mousedown();
for (const fn of windowEvents.pointerup) fn();
window.onPlaybackStateChange({ready:true, playing:true, duration:5, position:2});
assert.equal(element('seek').value, '2', 'unchanged click must release the timeline');
assert.equal(element('convert-flac').hidden, false);
assert.equal(element('cover').children[0].src, 'https://appassets.androidplatform.net/local-library/test/cover.jpg');
const card = element('mixer').children[0];
const slider = card.children[1].children[0].children[1];
const handle = card.children[1].children[0].children[2];
assert.equal(slider.max, '1');
assert.equal(card.style['--stem-position'], 'calc(100% + -12px)');
const pointer = (x, y = 0) => ({pointerId: 1, button: 0, clientX: x, clientY: y, cancelable: true, preventDefault() {}, stopPropagation() {}});
assert.equal(card.children[1].children[0].events.pointerdown, undefined, 'rail cannot start a volume drag');
handle.events.pointerdown(pointer(188));
handle.events.pointermove(pointer(185, 40));
assert.equal(previews.length, 0, 'vertical scrolling on a handle does not change gain');
handle.events.pointercancel();
handle.events.pointerdown(pointer(188));
assert.equal(previews.length, 0, 'a handle tap does not jump');
handle.events.pointermove(pointer(100));
assert.equal(Number(slider.value), 0.5, 'halfway uses the 176px handle travel');
assert.equal(card.style['--stem-position'], 'calc(50% + 0px)');
handle.events.pointermove(pointer(-200));
assert.equal(Number(slider.value), 0);
handle.events.pointermove(pointer(500));
assert.equal(Number(slider.value), 1);
handle.events.pointerup();
for (const gain of [0.8, 0.4, 0.25]) {
  slider.value = String(gain);
  slider.events.input();
  assert.deepEqual(previews.at(-1), [track.id, 0, gain, false]);
  assert.equal(calls.length, 0, 'drag previews must not wait for a disk save');
}
card.children[2].children[0].events.click();
assert.deepEqual(previews.at(-1), [track.id, 0, 0.25, true]);
card.children[2].children[1].children[1].events.click();
assert.deepEqual(previews.at(-1), [track.id, 0, 0.5, true]);
assert.equal(timers.size, 1, 'continuous input coalesces persistence');
for (const fn of timers.values()) fn();
timers.clear();
const saved = calls.pop();
assert.equal(saved[0], track.id);
assert.equal(JSON.parse(saved[1]).gains[0], 0.5);
assert.equal(JSON.parse(saved[1]).muted[0], true);
for (const eventName of ['selectstart', 'contextmenu']) {
  for (const editable of [false, true]) {
    let prevented = false;
    documentEvents[eventName]({target: {closest: () => editable ? {} : null}, preventDefault() {prevented = true;}});
    assert.equal(prevented, !editable, `${eventName} preserves editable fields only`);
  }
}
window.onPlaybackStateChange({ready: true, playing: false, duration: 5, position: 0});
assert.equal(element('ab-set-a').disabled, false);
element('ab-set-a').events.click();
window.onPlaybackStateChange({ready: true, playing: false, duration: 5, position: 3});
element('ab-set-b').events.click();
assert.deepEqual(loopCalls.at(-1), [track.id, 0, 3, true]);
assert.equal(element('ab-toggle').checked, true);
assert.equal(element('ab-marker-b').style.left, '60%');
assert.equal(element('ab-range').style.width, '60%');
element('ab-toggle').checked = false;
element('ab-toggle').events.change();
assert.deepEqual(loopCalls.at(-1), [track.id, 0, 3, false]);
element('ab-marker-a').events.pointerdown(pointer(0));
element('ab-marker-a').events.pointermove(pointer(80));
element('ab-marker-a').events.pointerup(pointer(80));
assert.deepEqual(loopCalls.at(-1), [track.id, 2, 3, false]);
element('ab-marker-a').events.pointerdown(pointer(80));
element('ab-marker-a').events.pointerup(pointer(80));
assert.equal(seeks.pop(), 2);
element('ab-toggle').checked = true;
element('ab-toggle').events.change();
assert.deepEqual(loopCalls.at(-1), [track.id, 2, 3, true]);
window.onPlaybackStateChange({ready: true, playing: false, duration: 5, position: 4});
element('ab-set-a').events.click();
assert.equal(element('ab-marker-b').hidden, true, 'A beyond B invalidates B as on desktop');
assert.equal(element('ab-toggle').disabled, true);
element('ab-clear').events.click();
assert.equal(element('ab-range').hidden, true);
assert.deepEqual(loopCalls.at(-1), [track.id, 0, 0, false]);
assert.equal(element('play').disabled, false);
assert.match(element('play').innerHTML, /<svg\b/);
assert.equal(element('play')['aria-label'], '재생');
window.onPlaybackStateChange({ready: true, playing: true, duration: 5, position: 1});
assert.match(element('play').innerHTML, /<svg\b/);
assert.equal(element('play').dataset.icon, 'pause');
assert.equal(element('play')['aria-label'], '일시정지');
window.onPlaybackStateChange({ready: true, playing: false, duration: 5, position: 1});
assert.equal(element('play').dataset.icon, 'play');
assert.equal(element('play').title, '재생');
window.onPlaybackStateChange({ready: false, playing: false, error: '파트 파일 없음'});
assert.equal(element('play').disabled, true);
assert.equal(element('subtitle').textContent, '파트 파일 없음');
window.onJobProgress({active: false, stage: 'error', detail: 'HTTP 403'});
assert.equal(element('job-panel').hidden, false);
assert.equal(element('job-detail').textContent, 'HTTP 403');
assert.equal(element('cancel').hidden, true);
window.onJobProgress({active: true, stage: 'converting', detail: '변환 중', progress: null});
assert.equal(element('add-source').disabled, true);
assert.equal(element('convert-flac').disabled, true);
window.onJobProgress({active: false, stage: 'complete', detail: '다운로드 2초 · 분리 처리 8초 · 전체 10초'});
assert.equal(element('job-panel').hidden, true);
// Repeat native snapshots must not restart or resurrect an expired error.
window.onJobProgress({active:false, stage:'error', detail:'첫 오류'});
const firstJobTimerID = timerId;
assert.equal(timerDelays.get(firstJobTimerID), 10000);
window.onJobProgress({active:false, stage:'error', detail:'첫 오류'});
assert.equal(timerId, firstJobTimerID);
timers.get(firstJobTimerID)();
assert.equal(element('job-panel').hidden, true);
window.onJobProgress({active:false, stage:'error', detail:'첫 오류'});
assert.equal(element('job-panel').hidden, true);
window.onJobProgress({active:false, stage:'error', detail:'새 오류'});
assert.equal(element('job-panel').hidden, false);
const nextJobTimer = timerId;
window.onJobProgress({active:true, stage:'inferencing', detail:'SCNet CPU 44100Hz rr2', progress:0.5});
assert.equal(timers.has(nextJobTimer), false, 'a new job cancels the old error timer');
assert.equal(element('job-panel').hidden, false);
assert.equal(element('job-title').textContent, '음원 분리 중');
assert.equal(element('job-detail').hidden, true);
window.onJobProgress({active:true, stage:'downloading', detail:'technical host 44100Hz'});
assert.equal(element('job-title').textContent, '유튜브 음원 다운로드 중');
window.onJobProgress({active:true, stage:'loading', detail:'모델 준비 · 화면을 유지해 주세요.'});
assert.equal(element('job-detail').textContent, '화면을 유지해 주세요.');
window.onPlaybackStateChange({ready:false, error:'지속 재생 오류'});
const playbackErrorTimerID = timerId;
assert.equal(timerDelays.get(playbackErrorTimerID), 10000);
window.onPlaybackStateChange({ready:false, error:'지속 재생 오류'});
assert.equal(timerId, playbackErrorTimerID);
timers.get(playbackErrorTimerID)();
assert.doesNotMatch(element('subtitle').textContent, /지속 재생 오류/);
window.onPlaybackStateChange({ready:false, error:'지속 재생 오류'});
assert.doesNotMatch(element('subtitle').textContent, /지속 재생 오류/);
window.onPlaybackStateChange({ready:false, error:'다른 오류'});
assert.equal(element('subtitle').textContent, '다른 오류');
const lastErrorTimer = timerId;
window.onPlaybackStateChange({ready:true, duration:5});
assert.equal(timers.has(lastErrorTimer), false);

element('convert-flac').events.click();
assert.deepEqual(calls.pop(), ['convert', track.id]);
window.onLibraryViewUpdate({...empty, tracks: [{...track, id: 'next', settings: {...track.settings, gains: [1.5, 1, 1, 1]}}], selectedId: 'next'});
assert.equal(element('mixer').children[0].children[1].children[0].children[1].value, '1', 'legacy gain is capped at 100%');
assert.equal(element('ab-marker-a').hidden, true, 'changing tracks clears markers');
window.onLibraryViewUpdate({...empty, tracks: [track, {...track, id:'other'}], selectedId:'other'});
assert.equal(element('tracks').children[0].children[2].hidden, true, 'unselected track delete must be hidden');
assert.equal(element('tracks').children[1].children[2].hidden, false, 'only selected track exposes delete');
// Queue capability is opt-in: legacy Android keeps the single-job gate.
const queueRemovals = [];
const queueRetries = [];
window.AndroidBridge.supportsYoutubeQueue = true;
window.AndroidBridge.removeQueuedYouTube = id => queueRemovals.push(id);
window.AndroidBridge.retryQueuedYouTube = id => queueRetries.push(id);
const queued = {paused:false,canAdd:true,items:[
  {id:'running',title:'처리 곡',url:'first',state:'running',detail:''},
  {id:'waiting',title:'대기 곡',url:'second',state:'waiting',detail:''},
  {id:'failed',title:'실패 곡',url:'third',state:'failed',detail:'접근 제한'}]};
window.onJobProgress({active:true,stage:'downloading',queue:queued});
assert.equal(element('add-youtube').disabled, false);
assert.equal(element('add-source').disabled, true);
assert.equal(element('youtube-queue').hidden, false);
assert.equal(element('queue-items').children.length, 3);
assert.equal(element('queue-items').children[0].children.length, 2, 'running item has no removal control');
element('queue-items').children[1].children[2].events.click();
assert.deepEqual(queueRemovals, ['waiting']);
element('queue-items').children[2].children[2].events.click();
assert.deepEqual(queueRetries, ['failed']);
assert.equal(element('queue-items').children[2].children[2].disabled, true, 'retry prevents double taps');
const sameRows = element('queue-items').children;
window.onJobProgress({active:true,stage:'inferencing',queue:queued});
assert.equal(element('queue-items').children, sameRows, 'progress alone must not rebuild queue DOM');
window.onJobProgress({active:false,stage:'cancelled',queue:{...queued,paused:true}});
assert.equal(element('queue-resume').hidden, false);
assert.equal(element('add-source').disabled, true, 'paused pending links keep file picker disabled');
window.onJobProgress({active:true,stage:'starting',queue:{...queued,canAdd:false}});
assert.equal(element('add-youtube').disabled, true);
window.onJobProgress({active:false,stage:'complete',queue:{paused:false,items:[{id:'done',state:'complete'}]}});
assert.equal(element('youtube-queue').hidden, true, 'successful queue must disappear');
assert.equal(element('job-panel').hidden, true, 'completed task must disappear');
window.onJobProgress({active:false,stage:'error',detail:'x'.repeat(3000)});
assert.ok(element('job-detail').textContent.length < 81, 'long global error is concise');
window.onJobProgress({active:false,stage:'error',detail:'x'.repeat(3000),queue:{paused:true,items:[{id:'failed',state:'failed',detail:'x'.repeat(3000)}]}});
assert.equal(element('job-panel').hidden, true, 'retry card replaces the redundant task error');
assert.ok(element('job-detail').textContent.length < 81, 'long native diagnostics are not shown in the job panel');
assert.ok(element('queue-items').children[0].children.at(-1).textContent.length < 81, 'queue error is concise');
window.AndroidBridge.supportsYoutubeQueue = false;
window.onJobProgress({active:true,stage:'downloading',queue:queued});
assert.equal(element('add-youtube').disabled, true);
assert.equal(element('youtube-queue').hidden, true);
console.log('PASS: handle-only horizontal volume / 0-100% geometry / scroll cancellation, A-B controls/markers/native bridge, live gains, selection/editing, library/playback/job/FLAC regressions');
