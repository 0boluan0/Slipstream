'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../../src/main/reading-pins');
const { createReadingReferenceStore } = require('../../src/main/reading-reference-store');

const work = process.argv[2];
app.setPath('userData', path.join(work, 'user'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
function Hidden(options) {
  const window = new BrowserWindow({ ...options, show: false,
    webPreferences: { ...options.webPreferences, backgroundThrottling: false } });
  window.show = window.showInactive = window.focus = () => {};
  return window;
}
async function until(fn, label) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { if (await fn()) return; await pause(25); }
  throw new Error('Timed out waiting for ' + label);
}

let manager;
app.whenReady().then(async () => {
  app.dock?.hide();
  // Exercise a real BrowserWindow against a stable bottom edge. macOS updates
  // the live work area asynchronously when Dock visibility changes. Drive that
  // change explicitly below instead of comparing positions across two areas.
  const point = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(point);
  const area = { ...display.workArea };
  assert(area.height >= 500, 'this integration test requires a desktop work area');
  area.height -= Math.min(16, area.height - 500);
  const testScreen = {
    getCursorScreenPoint: () => point,
    getDisplayNearestPoint: () => ({ ...display, workArea: { ...area } }),
    getDisplayMatching: bounds => {
      assert.equal(screen.getDisplayMatching(bounds).id, display.id);
      return { ...display, workArea: { ...area } };
    },
  };
  const requests = [];
  const passage = 'The validation set is used to select the threshold. The test set is used only once, after the threshold is fixed.';
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen: testScreen,
    referenceStore: createReadingReferenceStore(path.join(work, 'references')),
    getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'test' }),
    processReadingText: async ({ kind, selection }) => {
      requests.push(kind);
      if (kind === 'lookup') return { lookup: { quote: selection, meaning: '用于评估选择的数据。', note: '这里用于选择阈值。' } };
      return { translation: '验证集用于选择阈值，测试集只在阈值确定后使用一次。', terms: [] };
    } });
  assert(manager.openText(passage).success);
  const [card] = BrowserWindow.getAllWindows();
  const js = code => card.webContents.executeJavaScript(code);
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const settled = () => js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() =>
    requestAnimationFrame(() => resolve(true)))))`);
  // A BrowserWindow can already have shrunk while its renderer still has
  // the larger viewport from the previous view. Only sample one layout.
  const fits = async () => {
    const viewport = await js(`(() => {
      const rect = document.getElementById('scroll-area').getBoundingClientRect();
      const visible = [...document.querySelectorAll('.source-paragraph, .translation-paragraph, .segment-tools')].every(node => {
        const r = node.getBoundingClientRect();
        return !node.hidden && r.top >= rect.top && r.bottom <= rect.bottom - 8;
      });
      return visible ? innerHeight : 0;
    })()`);
    return viewport > 0 && Math.abs(viewport * card.webContents.getZoomFactor() - card.getContentBounds().height) < 1;
  };
  // Distinguish slow fixture startup from a rendered card that never fits.
  // Both share the same deadline. Only record dimensions and status.
  let progress = 'loading';
  await until(async () => {
    if (card.webContents.isLoadingMainFrame()) return false;
    const status = await js("document.querySelector('.segment')?.dataset.status");
    const height = card.getBounds().height;
    progress = (status || 'no segment') + ', height ' + height;
    return height < 500 && status === 'done';
  }, 'first fit').catch(error => { throw new Error(error.message + ' (' + progress + ')', { cause: error }); });
  card.setPosition(card.getBounds().x, area.y + area.height - card.getBounds().height);
  const initial = card.getBounds();
  assert.equal(initial.y + initial.height, area.y + area.height, 'initially flush with the work area');
  const reachable = selector => js(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node?.offsetWidth) return false;
    const b = node.getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight
      && node.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })()`);
  const escape = () => js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
  assert(await js("document.querySelector('main').getBoundingClientRect().top <= 50"), 'one row above the passage');
  assert(await reachable('#appearance'), 'reading size must be easy to find');
  await click('#appearance');
  assert(await reachable('#smaller') && await reachable('#larger'));
  await click('#larger');
  assert.equal(await js("getComputedStyle(document.querySelector('.translation-paragraph')).fontSize"), '17px');
  await click('#normal-size');
  assert.equal(await js("getComputedStyle(document.querySelector('.translation-paragraph')).fontSize"), '16px');
  await escape();
  assert.equal(await js('document.activeElement.id'), 'appearance');
  assert(await reachable('#documents'), 'document actions must be available');
  await click('#documents');
  for (const id of ['paper-select', 'open-references', 'library']) {
    assert(await reachable('#' + id), 'document action ' + id);
  }
  await escape();
  assert.equal(await js('document.activeElement.id'), 'documents');
  await settled();
  assert.deepEqual(card.getBounds(), initial, 'opening tools or returning to normal type must not shift the card');
  await click('.source-toggle');
  await until(fits, 'English, Chinese and actions above the footer');
  const expanded = card.getBounds();
  assert(expanded.height > initial.height);
  assert(expanded.y >= area.y && expanded.y + expanded.height <= area.y + area.height);
  const state = await js("window.readingPin.act('ready').then(r => r.state)");
  const start = passage.indexOf('validation set');
  await js(`window.readingPin.act('lookup', ${JSON.stringify({ revision: state.revision,
    segmentId: 0, start, end: start + 'validation set'.length })})`);
  await until(() => js("document.getElementById('lookup-meaning').innerText.length > 0"), 'term explanation');
  await click('#lookup-close');
  await until(fits, 'expanded excerpt after closing explanation');
  assert.deepEqual(card.getBounds(), expanded);
  await click('.source-toggle');
  await until(() => card.getBounds().height === initial.height, 'compact translation');
  assert.deepEqual(card.getBounds(), initial, 'restore position after fitting at bottom');
  const refit = () => js(`window.readingPin.act('fit', ${JSON.stringify({ revision: state.revision, height: initial.height })})`);
  area.height--;
  await refit();
  assert.deepEqual(card.getBounds(), { ...initial, y: initial.y - 1 }, 'stay inside a smaller work area');
  area.height++;
  await refit();
  assert.deepEqual(card.getBounds(), initial, 'a changed work area must not lose the original anchor');
  await click('#tab-parallel');
  await until(fits, 'parallel mode with both paragraphs');
  const twoLanguages = card.getBounds();
  await js("for (let i = 0; i < 5; i++) document.getElementById('larger').click()");
  await until(() => card.getBounds().height > twoLanguages.height, 'larger bilingual type');
  await until(fits, 'no bottom clipping at larger type');
  assert.equal(await js(`window.readingPin.act('fit', {revision:-1, height:1})`), false, 'stale layout');
  await js("for (let i = 0; i < 5; i++) document.getElementById('smaller').click()");
  await until(() => card.getBounds().height === twoLanguages.height && fits(), 'normal type')
    .catch(error => { throw new Error(error.message + ' (expected ' + twoLanguages.height
      + ', got ' + card.getBounds().height + ')', { cause: error }); });
  const target = area.y + 20;
  card.setPosition(card.getBounds().x, target);
  await click('#tab-translation');
  await until(() => card.getBounds().height === initial.height, 'translation after moving');
  assert.equal(card.getBounds().y, target, 'do not undo a position change');
  card.emit('will-resize', {}, card.getBounds());
  card.setSize(380, 248);
  await until(() => js('innerHeight <= 250'), 'manual sizing');
  const manual = card.getBounds();
  await click('.source-toggle');
  await click('#tab-parallel');
  await click('#appearance');
  await click('#larger');
  await escape();
  await settled();
  assert.deepEqual(card.getBounds(), manual);
  assert.deepEqual(requests, ['translate', 'lookup'], 'layout changes should not request another reading');
  manager.dispose();
  console.log('Card sizing passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
