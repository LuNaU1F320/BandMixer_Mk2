const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const events = {};
const subtitle = {textContent: '원곡을 분리하거나 유튜브 링크를 입력하세요.', hidden:false};
let update;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../Resources/Presentation.js'), 'utf8'), {
  document: {addEventListener: (event, fn) => {events[event] = fn;}, getElementById: () => subtitle},
  MutationObserver: class {constructor(fn) {update = fn;} observe() {}}
});
events.DOMContentLoaded(); assert(subtitle.hidden);
for (const value of ['4파트 · 4:10', '곡을 선택하세요.', '']) {subtitle.textContent = value; update(); assert(subtitle.hidden);}
for (const value of ['음원을 준비하고 있습니다…', '재생할 파일을 열지 못했습니다.']) {subtitle.textContent=value; update(); assert(!subtitle.hidden);}
for (const event of ['contextmenu','selectstart','dragstart']) {
  for (const editable of [false,true]) {
    let prevented = false;
    events[event]({target:{closest: selector => {assert.equal(selector, '#youtube-url, #rename-input'); return editable;}}, preventDefault: () => {prevented=true;}});
    assert.equal(prevented, !editable);
  }
}
console.log('PASS iOS presentation: normal subtitle hidden / preparation and errors retained / press menus blocked except paste fields');
