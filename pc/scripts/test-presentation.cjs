const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const timers = new Map(); let id = 0;
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/job-presentation.ts'), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
}).outputText, {exports: exportsObject, setTimeout: (fn, ms) => {assert.equal(ms, 10000); timers.set(++id, fn); return id;}, clearTimeout: key => timers.delete(key)});
const {TimedNotice, briefError, jobPresentation} = exportsObject;
let expired = 0;
const notice = new TimedNotice(() => expired++);
notice.update('failed:same'); const timer = id;
notice.update('failed:same'); assert.equal(id, timer);
timers.get(timer)(); assert.equal(expired, 1); assert(notice.dismissed);
notice.update('failed:same'); assert(notice.dismissed); assert.equal(id, timer);
notice.update('failed:new'); assert(!notice.dismissed); assert.equal(id, timer + 1);
notice.update(''); assert.equal(timers.size, 0); assert(!notice.dismissed);
assert.equal(jobPresentation({active:true,stage:'separating',detail:'CPU model 44100Hz'}).detail, '');
assert.equal(jobPresentation({active:true,stage:'unknown',detail:'raw'}).title, '음원 처리 중');
assert.equal(jobPresentation({active:true,stage:'loading',detail:'화면을 유지해 주세요.'}).detail, '화면을 유지해 주세요.');
assert(jobPresentation({active:false,stage:'failed',detail:'error'}).terminal);
assert(!jobPresentation({active:false,stage:'completed',detail:'done'}).terminal);
assert.equal(briefError('x'.repeat(2000)).length, 80);
assert.equal(briefError('first\nsecret stack'), 'first');
console.log('PASS PC presentation: stages / raw detail suppression / errors / timer deduplication and cancellation');

// Run the actual transport event registrations with a minimal DOM and invoke boundary.
const main = fs.readFileSync(path.join(__dirname, '../src/main.ts'), 'utf8');
const start = main.indexOf('function releaseSeek()');
const end = main.indexOf("el('speed').addEventListener", start);
const listeners = {}, seekEvents = {}, documentEvents = {};
const context = {seeking:false, playback:{position:2}, updates:0, failed:false,
  window:{addEventListener:(event, fn) => {listeners[event]=fn;}},
  document:{hidden:false, addEventListener:(event, fn) => {documentEvents[event]=fn;}},
  el:()=>({value:'4',addEventListener:(event,fn) => {seekEvents[event]=fn;}}),
  text:()=>{},time:x=>x, updateTransport:()=>{context.updates++;},
  invoke:async command => {if(context.failed)throw new Error('seek failed');return command==='playback_state'?{position:4}:undefined;},
  action:async work => {try{await work();}catch{}}
};
vm.createContext(context);
vm.runInContext(ts.transpileModule(main.slice(start,end), {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
for(const event of ['pointerup','pointercancel','mouseup','touchend','touchcancel','blur']) {
  seekEvents.input(); assert(context.seeking); listeners[event](); assert(!context.seeking);
}
seekEvents.input(); context.document.hidden=true; documentEvents.visibilitychange(); assert(!context.seeking);
(async()=>{
  for(const failed of [false,true]) {
    context.failed=failed; seekEvents.input(); seekEvents.change();
    await new Promise(resolve=>setImmediate(resolve)); assert(!context.seeking);
  }
  console.log('PASS PC seek: release / cancel / blur / hidden / successful and failed seek');
})().catch(error=>{console.error(error);process.exitCode=1;});
