'use strict';

// Isolated Electron fixture. No screenshots, credentials or model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-recover-pin-'));
app.setPath('userData', path.join(dir, 'profile'));
app.setPath('sessionData', path.join(dir, 'session'));
app.setPath('crashDumps', path.join(dir, 'diagnostics'));
app.on('window-all-closed', () => {});
let pins;
const cards = () => BrowserWindow.getAllWindows();
const until = async (predicate, label) => {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await predicate()) return; await pause(30); }
  throw new Error('Timed out waiting for ' + label);
};
const js = (window, code) => window.webContents.executeJavaScript(code);
const state = window => js(window, 'window.readingPin.act("ready").then(r => r.state)');
function finish(code) {
  pins?.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(code);
}
setTimeout(() => { console.error('Card recovery timed out'); finish(1); }, 42000).unref();
function simulateLoss(window) {
  if (process.argv.includes('--terminate-fixture')) window.webContents.forcefullyCrashRenderer();
  else window.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
}
async function recover(window) {
  let loaded = false;
  window.webContents.once('did-finish-load', () => { loaded = true; });
  simulateLoss(window);
  await until(() => loaded || window.isDestroyed(), 'card recovery');
  assert(!window.isDestroyed(), 'an interrupted renderer must retain the reading window');
  await until(() => js(window, '!!document.getElementById("restored") && !document.getElementById("restored").hidden'),
    'draft recovery notice');
  await js(window, 'document.querySelector("#restored button").click()');
  assert(await js(window, 'document.getElementById("restored").hidden'));
}
app.whenReady().then(async () => {
  app.dock?.hide();
  const jobs = [], errors = [];
  function HiddenWindow(options) {
    const window = new BrowserWindow({ ...options, show: false });
    window.show = window.showInactive = window.focus = () => {};
    return window;
  }
  const text = 'Updates appear after the device reconnects.';
  const result = { translation: '设备重新联网后才会显示更新。', terms: [] };
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    onError: message => errors.push(message),
    processReadingText(options) {
      const task = Promise.withResolvers();
      jobs.push({ ...task, options });
      return task.promise;
    } });
  assert(pins.openText(text).success);
  await until(() => jobs.length === 1, 'translation');
  const a = cards()[0];
  await recover(a);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].options.signal.aborted, false);
  jobs[0].resolve(result);
  await until(async () => (await state(a)).phase === 'done', 'original request');
  assert.equal((await state(a)).translation, result.translation);
  // A repeated crash cannot trigger an infinite reload loop.
  simulateLoss(a);
  await until(() => a.isDestroyed(), 'repeated renderer exit');
  assert.equal(errors.length, 1);
  assert(pins.openText(text).success);
  await until(() => jobs.length === 2, 'second card');
  const b = cards()[0];
  jobs[1].resolve(result);
  await until(async () => (await state(b)).phase === 'done', 'completed card');
  const payload = { target: 'translation', segmentId: 0, start: 2, end: 6, revision: (await state(b)).revision };
  await js(b, 'void window.readingPin.act("lookup",' + JSON.stringify(payload) + ')');
  await until(() => jobs.length === 3, 'Chinese selection');
  jobs[2].resolve({ lookup: { meaning: '设备要先恢复网络。' } });
  await until(async () => (await state(b)).lookupStatus === 'done', 'selected explanation');
  await recover(b);
  assert.equal((await state(b)).lookup.meaning, '设备要先恢复网络。');
  assert.equal(jobs.length, 3, 'no new translation or lookup during reload');
  assert(!await js(b, 'document.getElementById("clarify-form").hidden'));
  await js(b, 'document.getElementById("clarify-question").value="有时间吗？";document.getElementById("clarify-form").requestSubmit()');
  await until(() => jobs.length === 4, 'new follow-up');
  assert.deepEqual(jobs[3].options.focus, jobs[2].options.focus);
  assert.equal(jobs[3].options.question, '有时间吗？');
  assert.equal(jobs[3].options.text, text);
  await js(b, 'document.getElementById("close").click()');
  await until(() => b.isDestroyed(), 'explicit close');
  assert(jobs[3].options.signal.aborted);
  jobs[3].resolve({ lookup: { meaning: '迟到的回复。' } });
  await pause(350);
  assert.equal(cards().length, 0, 'an explicit close must never reopen a card');
  assert.equal(errors.length, 1);
  console.log('Card recovery passed: in-flight and completed work, selection, no duplicate request, bounded restart, explicit close.');
  finish(0);
}).catch(error => { console.error(error); finish(1); });
