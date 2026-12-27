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
  let switchable = false;
  // A local 2× fixture. The test never requests the desktop or its permissions.
  const image = nativeImage.createFromBitmap(Buffer.alloc(1280 * 800 * 4, 255), { width: 1280, height: 800 });
  ipcMain.handle('capture-overlay:action', (_event, action, value) => {
    if (action === 'ready') return { image: image.toDataURL(), mode: switchable ? 'regular' : null };
    if (action === 'mode') { win.webContents.send('capture-overlay:mode', value); return true; }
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
  assert.equal(await run("document.getElementById('modes').offsetWidth"), 0);
  switchable = true;
  await win.loadFile(path.join(directory, 'index.html'));
  await until(() => run("document.getElementById('screen').naturalWidth"), 'new screen');
  const center = id => run(`(() => {
    const rect = document.querySelector('${id}').getBoundingClientRect();
    return [Math.round(rect.x + rect.width / 2), Math.round(rect.y + rect.height / 2)];
  })()`);
  const tap = async point => {
    await send('mouseMove', ...point);
    await send('mouseDown', ...point);
    await send('mouseUp', ...point);
  };
  const button = await center('[data-mode="formula"]');
  await tap(button);
  const current = mode => run(`document.querySelector('[data-mode="${mode}"]').getAttribute('aria-pressed') === 'true'`);
  await until(() => current('formula'), 'point and choose handwriting');
  await tap(await center('#move-guide'));
  assert((await center('[data-mode="formula"]'))[1] < button[1]);
  assert.equal(calls.length, 3);
  await send('mouseDown', ...button);
  const key = digit => run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '${digit}' }))`);
  await key('3');
  await send('mouseUp', 35, 94);
  await until(clear, 'reselect');
  assert.equal(calls.at(-1).value.mode, 'formula', 'a mode cannot change during the drag');
  await key('3');
  await until(() => current('note'), 'small handwritten paragraph');
  for (const interruption of ['capture', 'blur']) {
    await run("document.addEventListener('pointerdown', e => { window.dragId = e.pointerId; }, { once: true })");
    await send('mouseDown', 10, 270);
    await send('mouseMove', 95, 288, true);
    assert(await selected(), 'starts a real pointer selection');
    if (interruption === 'capture') {
      await run('document.body.releasePointerCapture(window.dragId)');
      await send('mouseMove', 120, 298);
    } else {
      await run("window.dispatchEvent(new Event('blur'))");
    }
    assert(await clear(), 'stop displaying an interrupted selection');
    assert.match(await run("document.getElementById('instruction').innerText"), /重新框选/);
    assert(await run("document.getElementById('guide').offsetWidth > 0"), 'the next step must be visible');
    await send('mouseUp', 295, 342);
    assert.equal(calls.length, 4, 'a late release must not submit the old rectangle');
    assert(await current('note'), 'keep the chosen mode for the new selection');
  }
  await send('mouseDown', 10, 273);
  await send('mouseUp', 501, 308);
  await until(() => calls.length === 5, 'submit note');
  assert.deepEqual(calls.at(-1).value, { x: 10, y: 273, width: 491, height: 35, mode: 'note' });
  // Coalesced mouse moves can carry no buttons just before the actual
  // release. Only the release may commit. An abandoned drag must expire.
  await until(clear, 'ready for fast release');
  const releasedMove = () => win.webContents.sendInputEvent({ type: 'mouseMove', x: 60, y: 175 });
  await send('mouseDown', 22, 161);
  releasedMove();
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 194, y: 200, button: 'left', clickCount: 1 });
  await until(() => calls.length === 6 || clear(), 'quick release');
  assert.deepEqual(calls[5]?.value, { x: 22, y: 161, width: 172, height: 39, mode: 'note' });
  await until(clear, 'ready for missing release');
  await send('mouseDown', 22, 161);
  releasedMove();
  await until(clear, 'discard an unpaired mouse press');
  await send('mouseUp', 194, 200);
  assert.equal(calls.length, 6);
  for (const type of ['pointerleave', 'pointercancel']) {
    await run("document.addEventListener('pointerdown', e => { window.dragId = e.pointerId; }, { once: true })");
    await send('mouseDown', 22, 161);
    await run(`document.dispatchEvent(new PointerEvent('${type}', { pointerId: window.dragId, pointerType: 'mouse' }))`);
    assert(await clear());
    await send('mouseUp', 295, 242);
    assert.equal(calls.length, 6, 'interrupted drags must never submit');
  }
  console.log('Capture gestures passed');
  win.destroy();
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
