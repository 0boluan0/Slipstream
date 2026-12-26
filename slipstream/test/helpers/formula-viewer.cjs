'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, nativeImage, screen } = require('electron');
const { createReadingPins } = require('../../src/main/reading-pins');

const work = process.argv[2];
app.setPath('userData', work);
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
let manager, card, request;
function Hidden(options) {
  card = new BrowserWindow({ ...options, show: false,
    webPreferences: { ...options.webPreferences, backgroundThrottling: false } });
  card.show = card.showInactive = card.focus = () => {};
  return card;
}
const run = code => card.webContents.executeJavaScript(code);
const click = id => run(`document.getElementById(${JSON.stringify(id)}).click()`);
async function until(check, label) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { if (await check()) return; await pause(30); }
  throw new Error('Timeout waiting for ' + label);
}

app.whenReady().then(async () => {
  app.dock?.hide();
  const image = nativeImage.createFromPath(path.resolve(__dirname, '../../src/shared/reading-setup.png'));
  const { width, height } = image.getSize();
  const boxes = [{ x: 1248, y: 78, w: 182, h: 52 }, { x: 1469, y: 201, w: 181, h: 47 }];
  const input = { image: image.toDataURL(), destination: { backend: 'on_device', model: 'test', endpoint: '' } };
  const result = { text: 'The equation holds.', translation: '等式成立。', uncertain: ['请核对。'], terms: [] };
  const calls = [];
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'test', screenshotReadingMode: 'image' }),
    readScreenshot: args => {
      calls.push(args);
      request = Promise.withResolvers();
      return request.promise;
    },
  });
  function pixels(index) {
    // Compare every pixel within the detector box to the very same source.
    return run(`(() => {
      const canvas = document.getElementById('formula-pixels');
      const src = document.getElementById('source-image');
      if (!canvas?.offsetWidth || !src.naturalWidth) return false;
      const { x, y, w, h } = ${JSON.stringify(boxes[index])};
      const original = document.createElement('canvas');
      original.width = w; original.height = h;
      const ctx = original.getContext('2d');
      ctx.drawImage(src, x, y, w, h, 0, 0, w, h);
      const expected = ctx.getImageData(0, 0, w, h).data;
      const observed = canvas.getContext('2d').getImageData((canvas.width-w)/2, (canvas.height-h)/2, w, h).data;
      return expected.every((v, i) => v === observed[i]);
    })()`);
  }

  assert.equal(manager.openImage(input).success, true);
  calls[0].onFormulaAreas({ width, height, boxes });
  await until(() => !card.webContents.isLoadingMainFrame() && pixels(0), 'the first formula during recognition');
  assert.equal(await run("document.getElementById('copy').disabled"), true);
  calls[0].onTranslationStart();
  await until(() => run("document.getElementById('status').innerText.includes('翻译')"), 'translation progress');
  request.resolve(result);
  await until(() => run("document.getElementById('formula-reveal').offsetWidth && !document.getElementById('formula-pixels').offsetWidth"), 'auto collapse');
  await pause(180);
  const initial = card.getBounds().height;
  await click('formula-reveal');
  await until(() => pixels(0), 'the first formula alongside translation');
  await until(() => card.getBounds().height > initial, 'expanded card');
  await click('formula-next');
  await until(() => pixels(1), 'the second formula');
  await click('formula-zoom');
  assert.equal(await run("document.getElementById('formula-zoom').getAttribute('aria-pressed')"), 'true');
  assert.equal(await run(`(() => {
    const slider = document.getElementById('formula-pan');
    const frame = document.getElementById('formula-frame');
    if (!slider?.offsetWidth || frame.scrollWidth <= frame.clientWidth) return false;
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input'));
    return Math.abs(frame.scrollLeft + frame.clientWidth - frame.scrollWidth) <= 1;
  })()`), true, 'wide formulas have a visible way to reach the right edge');
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await until(() => card.getBounds().height === initial, 'return to translation');
  assert.equal(await run("document.querySelector('.translation-paragraph').textContent"), result.translation);
  await click('notice-image');
  await click('formula-original');
  await until(() => pixels(1), 'same position on screenshot tab');
  card.emit('will-resize', {}, card.getBounds());
  card.setSize(300, 350);
  await click('formula-prev');
  await until(() => pixels(0), 'narrow window');
  assert.equal(await run("document.getElementById('scroll-area').scrollWidth <= document.getElementById('scroll-area').clientWidth"), true);
  await until(() => run(`(() => {
    const box = id => document.getElementById(id).getBoundingClientRect();
    return box('formula-pixels').bottom <= box('scroll-area').bottom + 1;
  })()`), 'keep the selected close-up in view');
  await click('formula-hide');
  assert.equal(await run("document.getElementById('formula-pixels').width"), 0, 'release hidden pixels');
  assert.equal(calls.length, 1);
  manager.clear();
  assert.equal(manager.openImage(input).success, true);
  calls[1].onFormulaAreas({ width, height, boxes });
  await until(() => !card.webContents.isLoadingMainFrame() && pixels(0), 'new card');
  await click('formula-next');
  request.resolve(result);
  await until(() => run("!!document.querySelector('.translation-paragraph')"), 'answer');
  assert(await pixels(1), 'a reader inspecting a different formula keeps it open');
  manager.clear();
  assert.equal(manager.openImage(input).success, true);
  const pending = request;
  manager.clear();
  assert.equal(calls[2].signal.aborted, true);
  calls[2].onFormulaAreas({ width, height, boxes });
  pending.resolve(result);
  assert.equal(calls.length, 3);
  manager.dispose();
  console.log('Formula close-ups passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
