'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');

app.setPath('userData', process.argv[2]);
app.setPath('sessionData', path.join(process.argv[2], 'session'));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  app.dock?.hide();
  const directory = path.join(__dirname, '../../src/main/capture-overlay');
  const win = new BrowserWindow({ width: 640, height: 400, frame: false, show: false, useContentSize: true,
    webPreferences: { preload: path.join(directory, 'preload.js'), nodeIntegration: false,
      contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  const loaded = Promise.withResolvers();
  const calls = [];
  // A local 2× fixture. The test never requests the desktop or its permissions.
  const image = nativeImage.createFromBitmap(Buffer.alloc(1280 * 800 * 4, 255), { width: 1280, height: 800 });
  ipcMain.handle('capture-overlay:action', (_event, action, value) => {
    if (action === 'ready') return { image: image.toDataURL() };
    if (action === 'visible') { loaded.resolve(); return true; }
    calls.push({ action, value });
    return false; // Keep the same overlay for the next gesture.
  });
  await win.loadFile(path.join(directory, 'index.html'));
  await loaded.promise;
  const send = async (type, x, y, shift = false) => {
    const modifiers = type === 'mouseUp' ? [] : ['leftButtonDown'];
    if (shift) modifiers.push('shift');
    // Selection is already visible on pointerdown, before the first move.
    // Wait for the renderer to handle this exact input, including Shift.
    const event = type.replace('mouse', 'pointer').toLowerCase();
    await run(`window.received = null;
      document.addEventListener('${event}', e => {
        window.received = [e.clientX, e.clientY, e.shiftKey];
      }, { once: true })`);
    win.webContents.sendInputEvent({ type, x, y, button: 'left', modifiers, clickCount: 1 });
    await until(() => run('window.received'), 'missing ' + event);
    assert.deepEqual(await run('window.received'), [x, y, shift], event);
  };
  const until = async (predicate, label) => {
    const end = Date.now() + 8000;
    while (Date.now() < end) { if (await predicate()) return; await pause(35); }
    throw new Error(label);
  };
  const selected = () => run('!document.getElementById("selection").hidden');
  const clear = async () => !(await selected());
  await send('mouseDown', 70, 24);
  await send('mouseMove', 408, 43);
  await until(selected, 'single line');
  await send('mouseUp', 431, 49);
  await until(() => calls.length, 'commit on release');
  assert.deepEqual(calls[0], { action: 'select', value: { x: 70, y: 24, width: 361, height: 25 } });
  await until(clear, 'a rejected capture can be reselected');
  await send('mouseDown', 583, 376);
  await send('mouseMove', 96, 241, true);
  await until(selected, 'reverse drag');
  const placement = await run(`(() => {
    const get = id => document.getElementById(id);
    const rect = get('selection').getBoundingClientRect();
    const outside = id => {
      const area = get(id).getBoundingClientRect();
      return area.left >= rect.right || area.right <= rect.left || area.top >= rect.bottom || area.bottom <= rect.top;
    };
    return {
      guideHidden: !get('guide').offsetWidth,
      magnified: get('lens').offsetWidth > 0,
      lensOutside: outside('lens'),
      labelOutside: outside('size'),
      size: get('size').offsetWidth ? get('size').textContent : null,
    };
  })()`);
  assert.deepEqual(placement, {
    guideHidden: true, magnified: true, lensOutside: true, labelOutside: true, size: '974 × 270 px',
  }, 'the enlarged edge and physical dimensions cannot cover selected pixels');
  await send('mouseUp', 96, 241);
  await until(() => calls.length === 2, 'reverse commit');
  assert.deepEqual(calls[1].value, { x: 96, y: 241, width: 487, height: 135 });
  await until(clear, 'ready to retry');
  await send('mouseDown', 184, 144);
  await send('mouseUp', 186, 144);
  assert.equal(calls.length, 2);
  await send('mouseDown', 43, 70);
  await send('mouseMove', 125, 96);
  await until(selected, 'start final selection');
  await run("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
  await send('mouseUp', 125, 96);
  await until(() => calls.length === 3, 'cancel request');
  assert.deepEqual(calls.map(c => c.action), ['select', 'select', 'cancel']);
  console.log('Capture gestures passed');
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
