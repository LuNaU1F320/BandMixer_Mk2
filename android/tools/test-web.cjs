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
const seeks = [];
const documentEvents = {};
const timers = new Map();
let timerId = 0;
const window = {addEventListener() {}, removeEventListener() {}, AndroidBridge: {
  getLibraryView: () => JSON.stringify(empty), setSettings: (...args) => calls.push(args),
  previewStemGain: (...args) => previews.push(args),
  setLoopRange: (...args) => loopCalls.push(args), seek: seconds => seeks.push(seconds),
  convertTrackToFlac: id => calls.push(['convert', id]), renameTrack() {}
}};
runInNewContext(readFileSync(require('node:path').join(__dirname, '../app/src/main/assets/web/app.js'), 'utf8'), {
  window, document: {addEventListener: (name, fn) => {documentEvents[name] = fn;}, getElementById: element, querySelectorAll: () => [], createElement: () => new Element(), documentElement: new Element()},
  localStorage: {getItem() {}, setItem() {}}, console,
  setTimeout: fn => {timers.set(++timerId, fn); return timerId;}, clearTimeout: id => timers.delete(id), confirm: () => true,
  alert() {}, requestAnimationFrame: fn => fn(), Event: class {constructor(type) {this.type = type;}},
});
const track = {id: 'test-id', title: '한글_곡 이름', duration: 5, stems: ['test/vocals.wav'], cover: 'test/cover.jpg', settings: {gains: [1,1,1,1], muted: [false,false,false,false], speed: 1}};
window.onLibraryViewUpdate({...empty, tracks: [track], selectedId: track.id, coverPath: 'https://appassets.androidplatform.net/local-library/test/cover.jpg'});
assert.equal(element('title').textContent, track.title);
assert.equal(element('track-count').textContent, '1');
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
assert.equal(element('job-panel').hidden, false);
assert.equal(element('job-title').textContent, '작업 완료');
assert.equal(element('job-detail').textContent, '다운로드 2초 · 분리 처리 8초 · 전체 10초');
element('convert-flac').events.click();
assert.deepEqual(calls.pop(), ['convert', track.id]);
window.onLibraryViewUpdate({...empty, tracks: [{...track, id: 'next', settings: {...track.settings, gains: [1.5, 1, 1, 1]}}], selectedId: 'next'});
assert.equal(element('mixer').children[0].children[1].children[0].children[1].value, '1', 'legacy gain is capped at 100%');
assert.equal(element('ab-marker-a').hidden, true, 'changing tracks clears markers');
console.log('PASS: handle-only horizontal volume / 0-100% geometry / scroll cancellation, A-B controls/markers/native bridge, live gains, selection/editing, library/playback/job/FLAC regressions');
