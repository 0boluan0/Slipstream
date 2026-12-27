'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const main = path.join(__dirname, '../src/main');
const entry = require('node:url').pathToFileURL(path.join(main, 'capture-overlay/index.html')).href;
const bounds = { x: -1440, y: 0, width: 1440, height: 900 };
let handlers, windows, snapshots, loadFailure;
const image = { isEmpty: () => false, getSize: () => ({ width: 2880, height: 1800 }), toDataURL: () => 'data:image/png;base64,fixture',
  crop: rect => ({ toPNG: () => Buffer.from(JSON.stringify(rect)) }) };
class Window extends EventEmitter {
  constructor(options) {
    super(); this.options = options; this.destroyed = false;
    this.webContents = new EventEmitter(); this.webContents.id = windows.length + 1;
    this.webContents.send = (key, value) => this.webContents.emit(key, value);
    this.webContents.mainFrame = { url: entry }; this.webContents.setWindowOpenHandler = () => {};
    windows.push(this);
  }
  loadFile() { return loadFailure ? Promise.reject(new Error('load failed')) : Promise.resolve(); }
  destroy() { this.destroyed = true; this.emit('closed'); }
  isDestroyed() { return this.destroyed; }
  setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} showInactive() {} show() {} focus() {}
}
function load(platform = 'darwin', ids = [1]) {
  handlers = new Map(); windows = []; loadFailure = false;
  snapshots = Promise.resolve(ids.map(id => ({ display_id: String(id), thumbnail: image })));
  const fake = { BrowserWindow: Window, desktopCapturer: { getSources: () => snapshots },
    ipcMain: { handle: (key, handler) => handlers.set(key, handler), removeHandler: key => handlers.delete(key) },
    screen: { getAllDisplays: () => ids.map(id => ({ id, scaleFactor: 2, bounds })), getDisplayNearestPoint: () => ({ id: 1 }), getCursorScreenPoint: () => ({ x: -100, y: 50 }) } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(main, 'capture-overlay.js'), 'utf8'), {
    module, exports: module.exports, __dirname: main, require: name => name === 'electron' ? fake : require(name),
    Buffer, setTimeout, clearTimeout, process: { platform },
  });
  return module.exports;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
async function run() {
  let api = load();
  assert.deepEqual(JSON.parse(JSON.stringify(api.selectionRect({ x: 10, y: 20, width: 100, height: 60 }, bounds, image.getSize()))), { x: 20, y: 40, width: 200, height: 120 });
  for (const rect of [{ x: -1, y: 2, width: 30, height: 30 }, { x: 1, y: 2, width: 7, height: 50 }, { x: 1400, y: 2, width: 80, height: 50 }, { x: NaN, y: 2, width: 30, height: 30 }]) assert.equal(api.selectionRect(rect, bounds, image.getSize()), null);
  const selected = api.selectRegion(); await tick();
  const handler = handlers.get('capture-overlay:action'), window = windows[0];
  assert.equal(window.options.webPreferences.sandbox, true); assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.fullscreen, false, 'macOS retains its existing window behavior');
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  assert.equal(handler(event, 'mode', 'formula'), false);
  assert.equal(handler(event, 'select', { x: 10, y: 20, width: 100, height: 60, mode: 'note' }), false);
  assert.throws(() => handler({ ...event, senderFrame: { url: entry } }, 'select', {}), /Untrusted/u);
  assert.equal(handler(event, 'select', { x: -10, y: 20, width: 100, height: 50 }), false);
  handler(event, 'select', { x: 10, y: 20, width: 100, height: 60 });
  assert.deepEqual(JSON.parse((await selected).toString()), { x: 20, y: 40, width: 200, height: 120 });
  assert.equal(handlers.size, 0); assert.equal(window.isDestroyed(), true);
  api = load('darwin', [1, 2]);
  const outcomes = [];
  const shared = api.selectRegion({ onMode: choice => outcomes.push(choice) });
  await tick();
  const choose = handlers.get('capture-overlay:action');
  const observed = [];
  const [left, right] = windows.map(({ webContents: sender }) => {
    const request = (action, value) => choose({ sender, senderFrame: sender.mainFrame }, action, value);
    sender.on('capture-overlay:mode', mode => observed.push([sender.id, mode]));
    assert.equal(request('ready').mode, 'regular');
    request('visible');
    return request;
  });
  assert.equal(left('mode', 'other'), false);
  assert.equal(left('mode', 'formula'), true);
  assert.deepEqual(observed, [[1, 'formula'], [2, 'formula']]);
  const area = { x: 10, y: 20, width: 100, height: 60 };
  assert.equal(right('select', area), false);
  assert.equal(right('select', { ...area, mode: 'regular' }), false);
  assert.equal(right('select', { ...area, mode: 'formula', width: 0 }), false);
  assert.deepEqual(outcomes, []);
  assert.equal(right('select', { ...area, mode: 'formula' }), true);
  assert.deepEqual(JSON.parse((await shared).toString()), { x: 20, y: 40, width: 200, height: 120 });
  assert.deepEqual(outcomes, ['formula']);
  assert(windows.every(w => w.isDestroyed()));
  api = load('win32');
  const windowsSelection = api.selectRegion(); await tick();
  const fullWindow = windows[0];
  assert.equal(fullWindow.options.fullscreen, true, 'Windows capture must include the taskbar area');
  assert.equal(fullWindow.options.resizable, true, 'Windows fullscreen must be allowed to exceed the work area');
  assert.equal(fullWindow.options.maximizable, true);
  handlers.get('capture-overlay:action')({ sender: fullWindow.webContents, senderFrame: fullWindow.webContents.mainFrame }, 'select', { x: 10, y: 20, width: 100, height: 60 });
  assert.deepEqual(JSON.parse((await windowsSelection).toString()), { x: 20, y: 40, width: 200, height: 120 });
  api = load(); snapshots = new Promise(() => {});
  const controller = new AbortController(), waiting = api.selectRegion({ signal: controller.signal }); controller.abort();
  await assert.rejects(waiting, error => error.isCancellation === true);
  snapshots = Promise.resolve([{ display_id: '1', thumbnail: image }]);
  const next = api.selectRegion(); await tick();
  handlers.get('capture-overlay:action')({ sender: windows[0].webContents, senderFrame: windows[0].webContents.mainFrame }, 'cancel');
  await assert.rejects(next, error => error.isCancellation === true); assert.equal(handlers.size, 0);
  api = load(); loadFailure = true;
  await assert.rejects(api.selectRegion(), /view unavailable/u); assert.equal(handlers.size, 0);
  console.log('capture crop scaling, sender trust, cancellation and cleanup checks passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
