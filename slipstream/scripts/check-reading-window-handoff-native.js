'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, screen, nativeImage } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');
const { createReadingProcessor } = require('../src/main/reading-service');
const { createReadingReferenceStore } = require('../src/main/reading-reference-store');
const { createTermCardStore } = require('../src/main/term-card-store');
const { createTermLibrary } = require('../src/main/term-library');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-window-handoff-'));
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await predicate()) return; await pause(25); }
  const windows = BrowserWindow.getAllWindows().map(w => ({
    id: w.id, visible: w.isVisible(), focused: w.isFocused(), floating: w.isAlwaysOnTop(),
  }));
  throw new Error(`Timed out: ${label}. Fixture windows: ${JSON.stringify(windows)}`);
}
const act = (window, action) => window.webContents.executeJavaScript(`window.readingPin.act(${JSON.stringify(action)})`);
const state = async (window) => (await act(window, 'ready')).state;
const findWindow = (title) => BrowserWindow.getAllWindows().find((window) => window.getTitle() === title);
let manager;
let library;
function cleanup() {
  manager?.dispose(); library?.dispose();
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  fs.rmSync(work, { recursive: true, force: true });
}

app.whenReady().then(async () => {
  library = createTermLibrary({ BrowserWindow, ipcMain, shell: {}, dialog: {},
    store: createTermCardStore(path.join(work, 'cards')) });
  const settingsWindow = new BrowserWindow({ width: 640, height: 600, show: false });
  await settingsWindow.loadURL('data:text/html,<title>Settings fixture</title><p>Settings fixture</p>');
  const counts = [];
  let cancelRegion = true;
  const waiting = Promise.withResolvers();
  manager = createReadingPins({ BrowserWindow, ipcMain, screen, onReadingCount: count => counts.push(count),
    getSettings: () => ({ setupMode: 'full', activeBackend: 'custom', activeModel: 'fixture',
      screenshotReadingMode: 'image', customEndpointUrl: 'http://127.0.0.1:11434/v1' }),
    getMainWindow: () => settingsWindow, referenceStore: createReadingReferenceStore(path.join(work, 'references')),
    processReadingText: createReadingProcessor(async () => JSON.stringify({
      translation: '三角形有三条边。', terms: [], references: [],
    })),
    onOpenLibrary: () => library.open(),
    onOpenSettings: () => { settingsWindow.show(); settingsWindow.focus(); },
    nativeImage,
    requestCapturePermission: async () => ({ granted: true }),
    captureRegion: async (_file, { inMemory }) => {
      assert(inMemory);
      if (cancelRegion) throw Object.assign(new Error('Esc'), { isCancellation: true });
      return fs.readFileSync(path.join(__dirname, '../src/shared/reading-setup.png'));
    },
    readScreenshot: () => waiting.promise,
  });
  settingsWindow.show();
  settingsWindow.focus();
  await until(() => settingsWindow.isFocused(), 'home focused');
  assert(manager.openText('A triangle has three sides.').success);
  const reader = findWindow('Slipstream · 阅读卡片');
  await until(async () => (await state(reader)).phase === 'done', 'reader fixture');
  await until(() => reader.isVisible(), 'reader visible');
  assert(reader.isFocused(), 'starting a reading from the active home transfers keyboard focus to the card');
  assert.deepEqual(counts, [1]);
  const overlap = { x: 100, y: 100, width: 640, height: 600 };
  reader.setBounds(overlap);
  for (const [action, getUtility] of [
    ['library', () => findWindow('Slipstream · 术语卡片盒')],
    ['settings', () => settingsWindow],
    ['reference-open', () => findWindow('Slipstream · 本文速查')],
  ]) {
    reader.show(); reader.focus();
    await until(() => reader.isFocused(), 'reader focused before handoff');
    assert.equal(reader.isAlwaysOnTop(), true);
    await act(reader, action);
    await until(() => getUtility()?.isVisible(), `${action} shown`);
    const utility = getUtility();
    utility.setBounds(overlap);
    await until(() => utility.isFocused(), `${action} focused`);
    assert.equal(reader.isAlwaysOnTop(), false, `${action}: overlapping reader yields to the opened utility`);
    assert.equal((await state(reader)).topmost, true, `${action}: explicit pin preference is retained`);
    reader.focus();
    await until(() => reader.isFocused() && reader.isAlwaysOnTop(), `${action}: return restores pin preference`);
    console.log(`ok - ${action}: native overlapping utility gets focus, reader yields and refocus restores its pin`);
  }
  await act(reader, 'toggle-top');
  assert.equal(reader.isAlwaysOnTop(), false);
  await act(reader, 'library');
  await until(() => findWindow('Slipstream · 术语卡片盒').isFocused(), 'library focused for unpinned reader');
  reader.focus();
  await until(() => reader.isFocused(), 'unpinned reader refocused');
  assert.equal(reader.isAlwaysOnTop(), false, 'a deliberately unpinned reader stays unpinned after handoff');
  assert.equal((await state(reader)).topmost, false);
  const expanded = reader.getBounds();
  await act(reader, 'collapse');
  assert.equal((await state(reader)).collapsed, true);
  const references = findWindow('Slipstream · 本文速查');
  references.show(); references.focus();
  await until(() => references.isFocused(), 'reference panel focused');
  assert.deepEqual(counts, [1], 'reference panels do not count as reading cards');
  assert.equal(manager.showLatest(), true);
  await until(() => reader.isFocused(), 'recover latest reading');
  assert.equal((await state(reader)).collapsed, false);
  assert.equal(reader.getBounds().height, expanded.height);
  assert.equal(reader.isAlwaysOnTop(), false);
  assert(manager.openText('A second example.').success);
  const second = BrowserWindow.getAllWindows().find(window => window !== reader && window.getTitle() === 'Slipstream · 阅读卡片');
  await until(() => second?.isVisible(), 'second card visible');
  second.focus(); await until(() => second.isFocused(), 'second card focused');
  assert.deepEqual(counts, [1, 2]);
  const navigation = w => w.webContents.executeJavaScript(`(() => {
    const target = document.querySelector('#next-reader');
    return target?.getBoundingClientRect().width ? target.getAttribute('aria-label') : null;
  })()`);
  assert.match(await navigation(second), /第 2 张，共 2 张/u);
  assert.equal(await navigation(references), null, 'paper references are not readers');
  await act(reader, 'collapse');
  await second.webContents.executeJavaScript('document.querySelector("#next-reader").click()');
  await until(() => reader.isFocused(), 'next switches around to the earlier live card');
  assert.equal((await state(reader)).collapsed, false, 'switching restores a collapsed card');
  await until(async () => (await navigation(reader))?.includes('第 1 张'), 'older card shows position');
  for (const type of ['keyDown', 'keyUp']) reader.webContents.sendInputEvent({ type, keyCode: 'Tab', modifiers: ['control', 'shift'] });
  await until(() => second.isFocused(), 'previous with the keyboard');
  const shared = { x: 32, y: 70, width: 310, height: 380 };
  reader.setBounds(shared);
  second.setBounds(shared);
  reader.focus();
  await until(() => reader.isFocused() && !second.isAlwaysOnTop(), 'the focused, unpinned reader must remain visible');
  assert((await state(second)).topmost, 'temporarily yielding does not change the pin button');
  reader.setPosition(shared.x + shared.width + 16, shared.y);
  await until(() => second.isAlwaysOnTop(), 'moving clear restores other pins');
  reader.setBounds(shared);
  await until(() => !second.isAlwaysOnTop(), 'moving into overlap yields again');
  await act(reader, 'toggle-top');
  await until(() => reader.isAlwaysOnTop() && second.isAlwaysOnTop(), 'both cards pinned');
  await act(reader, 'toggle-top');
  await until(() => !reader.isAlwaysOnTop() && !second.isAlwaysOnTop(), 'user unpins in place');
  second.focus();
  await until(() => second.isFocused() && second.isAlwaysOnTop(), 'refocusing floating card restores it');
  second.close();
  await until(() => second.isDestroyed(), 'second card closed');
  await until(async () => !(await navigation(reader)), 'single reader needs no switcher');
  assert.equal(manager.showLatest(), true);
  await until(() => reader.isFocused(), 'earlier living card restored');
  reader.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await until(() => reader.isDestroyed(), 'Escape closes recovered reader');
  assert.equal(manager.showLatest(), false);
  assert.deepEqual(counts, [1, 2, 1, 0]);
  // A cancelled crop should return the keyboard to the same reader.
  // An accepted one should focus the new card and keep the home responsive.
  const previous = BrowserWindow.getAllWindows();
  settingsWindow.show();
  settingsWindow.focus();
  await until(() => settingsWindow.isFocused(), 'home ready for screenshot');
  assert((await manager.capture({ owner: settingsWindow.webContents.id })).cancelled);
  await until(() => settingsWindow.isFocused(), 'cancel returns to active home');
  cancelRegion = false;
  const result = await manager.capture({ owner: settingsWindow.webContents.id });
  assert(result.pinned);
  const next = BrowserWindow.getAllWindows().find(window => !previous.includes(window));
  await until(() => next?.isFocused(), 'direct screenshot focuses the newly opened card');
  assert.equal((await state(next)).phase, 'recognizing');
  assert.equal(settingsWindow.isVisible(), false);
  cancelRegion = true;
  assert((await manager.capture({ owner: settingsWindow.webContents.id })).cancelled);
  await until(() => next.isFocused(), 'cancel returns to active card');
  settingsWindow.show();
  settingsWindow.focus();
  await until(() => settingsWindow.isFocused(), 'reopened home before the screenshot arrives');
  waiting.resolve({ text: 'A dot is marked.', translation: '标了一个点。', terms: [], uncertain: [] });
  await until(async () => (await state(next)).phase === 'done', 'slow screenshot completes');
  assert(settingsWindow.isFocused());
  assert.deepEqual(counts, [1, 2, 1, 0, 1]);
  console.log('Native utility handoff passed with overlapping windows and preserved reader pin preference. No live service or user profile used.');
  cleanup(); app.exit(0);
}).catch((error) => { console.error(error); cleanup(); app.exit(1); });
setTimeout(() => { console.error('Window handoff test timed out'); cleanup(); app.exit(1); }, 40000).unref();
