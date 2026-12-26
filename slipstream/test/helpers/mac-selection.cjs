'use strict';

// Isolated AppKit/reading-window integration. The fixture never reads the
// system clipboard, sends a model request or shows a window.
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../../src/main/reading-pins');
const work = process.argv[2];
app.setPath('userData', path.join(work, 'user'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
let manager;
function finish(code) {
  manager?.dispose();
  app.exit(code);
}
async function until(predicate, label) {
  const end = Date.now() + 9000;
  while (Date.now() < end) { if (await predicate()) return; await pause(20); }
  throw new Error('Timed out waiting for ' + label);
}
const js = (card, script) => card.webContents.executeJavaScript(script);
const state = card => js(card, 'window.readingPin.act("ready").then(r=>r.state)');
function Hidden(options) {
  const window = new BrowserWindow({ ...options, show: false });
  window.show = window.showInactive = window.focus = () => {};
  return window;
}
const text = 'Compare the two readings of Δx.\nΔx = 2λ. 🏁';
const source = 'The second result depends on the first.';
app.whenReady().then(async () => {
  app.dock?.hide();
  let backend = 'on_device';
  const sent = [];
  const home = { isDestroyed: () => false, isFocused: () => false, hide: () => assert.fail('must not touch home draft') };
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => home,
    getSettings: () => ({ setupMode: backend === 'free_translate' ? 'translation-only' : 'full',
      screenshotReadingMode: 'image', activeBackend: backend, activeModel: 'fixture' }),
    processReadingText: async request => {
      sent.push({ backend: request.settingsSnapshot.activeBackend, source: request.text });
      return { translation: '已翻译选中的文字。', terms: [] };
    } });
  async function open(value) {
    const before = BrowserWindow.getAllWindows();
    assert(manager.openSelection(value).success);
    const card = BrowserWindow.getAllWindows().find(w => !before.includes(w));
    await until(() => !card.webContents.isLoadingMainFrame() && js(card, '!!window.readingPin && !!document.querySelector("#confirm")'), 'card');
    return card;
  }
  const attach = require(path.join(work, 'provider.node'));
  const monitor = require(path.join(work, 'memory.node'));
  assert.throws(() => monitor('invalid'));
  monitor(active => assert.equal(typeof active, 'boolean'));
  const sendFixture = require(path.join(work, 'sender.node'));
  assert.throws(() => attach('invalid'));
  const received = [];
  const driver = require('../../src/main/reading-mac-selection').install({
    attach, ready: () => true, report: () => assert.fail('unexpected application error'),
    open: value => { received.push(value); return manager.openSelection(value); },
  });
  assert.equal(driver.available, true);
  assert.throws(() => attach(() => {}), 'cannot replace a provider');
  assert.equal(sendFixture(), 3);
  await until(() => received.length === 1, 'native dispatch');
  assert.deepEqual(received, [text]);
  const [a] = BrowserWindow.getAllWindows();
  await until(() => !a.webContents.isLoadingMainFrame() && js(a, '!!window.readingPin'), 'native card');
  await until(async () => (await state(a)).phase === 'done', 'automatic device read');
  assert.deepEqual(sent, [{ backend, source: text }]);
  assert.equal(await js(a, "window.readingPin.act('retake')"), false);
  assert.equal((await state(a)).paperId, null, 'no ambient paper is inferred from an application selection');
  assert.equal(await js(a, 'document.getElementById("tab-image").hidden'), true);

  backend = 'deepseek';
  const b = await open(source);
  const preview = await state(b);
  assert.equal(preview.phase, 'review');
  assert.equal(await js(b, 'document.getElementById("source-editor").value'), source);
  await js(b, "document.getElementById('source-editor').value = 'The shorter selection.'");
  assert.equal(await js(b, 'document.getElementById("review-image").hidden'), true);
  assert.equal(await js(b, 'document.getElementById("retake").hidden'), true);
  assert.match(await js(b, 'document.getElementById("selection-destination").innerText'), /DeepSeek/);
  assert(!await js(b, 'document.getElementById("selection-destination").innerText.includes("图片")'));
  assert.equal(sent.length, 1);
  b.setContentSize(280, 220);
  await until(() => js(b, 'innerWidth <= 280 && innerHeight <= 220'), 'narrow window');
  const visible = await js(b, `['selection-destination', 'source-editor', 'confirm', 'selection-cancel'].map(id => {
    const rect = document.getElementById(id)?.getBoundingClientRect();
    return [id, Boolean(rect && rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight
      && rect.left >= 0 && rect.right <= innerWidth && document.elementFromPoint(rect.x + 4, rect.y + 4)?.id === id)];
  })`);
  assert.deepEqual(visible.filter(([, fits]) => !fits), [], 'essential controls should be visible together');
  // Neither configuration changes nor a stale confirm may submit the selection.
  manager.invalidateProcessing();
  backend = 'openai';
  await until(async () => (await state(b)).destination.includes('OpenAI'), 'changed service');
  assert.match(await js(b, 'document.getElementById("selection-destination").innerText'), /OpenAI/);
  await js(b, `window.readingPin.act('translate', {revision: ${preview.revision}, text: 'old'})`);
  assert.equal(sent.length, 1);
  assert.equal(await js(b, "document.getElementById('source-editor').value"), 'The shorter selection.');
  await js(b, "document.getElementById('confirm').click()");
  await until(async () => (await state(b)).phase === 'done', 'confirmed use');
  assert.deepEqual(sent.slice(1), [{ backend: 'openai', source: 'The shorter selection.' }]);

  backend = 'free_translate';
  const c = await open(source);
  assert.equal((await state(c)).phase, 'review');
  assert.match(await js(c, 'document.getElementById("selection-destination").innerText'), /Google Translate/);
  // The renderer can disappear before executeJavaScript replies. Exercise
  // that order explicitly and use native destruction as the completion signal.
  const closed = until(() => c.isDestroyed(), 'cancelled selection');
  await Promise.race([closed, js(c, 'document.getElementById("selection-cancel").click(); new Promise(() => {})')]);
  await closed;
  assert.equal(sent.length, 2);
  assert.equal((await state(a)).sourceText, text);
  // A provider change before the first renderer is ready cannot silently
  // redirect an automatic device-only lookup.
  backend = 'on_device';
  const before = BrowserWindow.getAllWindows();
  assert(manager.openSelection(text).success);
  backend = 'deepseek';
  const d = BrowserWindow.getAllWindows().find(w => !before.includes(w));
  await until(() => !d.webContents.isLoadingMainFrame() && js(d, '!!document.querySelector("#confirm")'), 'race fixture');
  await until(async () => (await state(d)).phase === 'review', 'automatic request revalidation');
  assert.equal(sent.length, 2);
  console.log('Selection cards passed: device-only automatic read, display before explicit consent, unchanged draft, provider race, cancellation.');
  finish(0);
}).catch(error => { console.error(error); finish(1); });
