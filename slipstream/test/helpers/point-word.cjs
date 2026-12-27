'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../../src/main/reading-pins');

const work = process.argv[2];
app.setPath('userData', work);
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
let manager, card;
function Hidden(options) {
  card = new BrowserWindow({ ...options, show: false,
    webPreferences: { ...options.webPreferences, backgroundThrottling: false } });
  card.show = card.showInactive = card.focus = () => {};
  return card;
}
const run = code => card.webContents.executeJavaScript(code).catch(error => {
  throw new Error('Card script failed: ' + code, { cause: error });
});
const click = id => run(`document.getElementById(${JSON.stringify(id)}).click()`);
async function until(check, label) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { if (await check()) return; await pause(30); }
  throw new Error('Timeout waiting for ' + label);
}


  app.dock?.hide();
app.whenReady().then(async () => {
  app.dock?.hide();
  const sentence = 'We record the first pass. For $x_i$ we record the second pass separately.';
  const requests = [];
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen,
    getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    processReadingText: async ({ kind, text, selection, selectionRange }) => {
      requests.push({ kind, text, selection, selectionRange });
      if (kind === 'lookup') return { lookup: { quote: selection, meaning: '记录', note: '记下第二次的结果。',
        basis: 'contextual', sourceQuote: sentence } };
      return { translation: '记下第一遍的结果。对 $x_i$ 单独记录第二遍的结果。', terms: [] };
    } });
  assert(manager.openText(sentence).pinned);
  await until(() => run("document.querySelector('.segment')?.dataset.status === 'done'"), 'short reading');
  await click('tab-parallel');
  await until(() => run("document.querySelector('.source-paragraph')?.offsetWidth > 0"), 'show source');
  await run('document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))');
  const point = async target => run(`(() => {
    const source = document.querySelector('.source-paragraph');
    const center = r => [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    if (${JSON.stringify(target)} === 'math') return center(source.querySelector('.katex').getBoundingClientRect());
    const text = [...source.childNodes].filter(n => n.nodeType === 3 && n.data.includes('record')).at(-1);
    const r = new Range();
    const i = text.data.lastIndexOf('record');
    r.setStart(text, i);
    r.setEnd(text, i + 6);
    return center(r.getClientRects()[0]);
  })()`);
  async function mouse(type, [x, y], modifiers = ['alt']) {
    const event = type.toLowerCase();
    await run(`window.received = false; document.addEventListener('${event}', () => { window.received = true; }, { once: true }); true`);
    card.webContents.sendInputEvent({ type, x, y, modifiers, button: 'left', clickCount: 1 });
    await until(() => run('window.received'), event);
  }
  async function tap(pos, modifiers) {
    await mouse('mouseDown', pos, modifiers);
    await mouse('mouseUp', pos, modifiers);
  }
  const word = await point('word');
  const math = await point('math');
  await tap(word, []);
  await mouse('mouseMove', math);
  const highlight = () => run("Array.from(CSS.highlights.get('reader-point') || [], r => r.toString()).join('')");
  assert.equal(await highlight(), '', 'the glyphs in an equation are not prose');
  await tap(math);
  await mouse('mouseMove', word);
  assert.equal(await highlight(), 'record', 'preview exactly the target before clicking');
  assert.equal(requests.length, 1, 'ordinary clicks, formulas and hovering do not send text');
  await mouse('mouseDown', word);
  await mouse('mouseUp', word, []);
  await tap(word, ['alt', 'shift']);
  await mouse('mouseDown', word);
  await mouse('mouseMove', math, ['alt', 'leftButtonDown']);
  await mouse('mouseUp', math);
  assert.equal(requests.length, 1);
  await run('window.getSelection().removeAllRanges()');
  await tap(word);
  await until(() => requests.length === 2, 'lookup by modifier click');
  const start = sentence.lastIndexOf('record');
  assert.deepEqual(requests[1], {
    kind: 'lookup', text: sentence, selection: 'record', selectionRange: { start, end: start + 6 },
  }, 'resolve the occurrence after math back to the exact source range');
  await until(() => run("document.getElementById('lookup-meaning').innerText === '记录'"), 'answer');
  assert.equal(await highlight(), '');
  await until(() => run("CSS.highlights.has('reader-word')"), 'show the word while reading its definition');
  assert.deepEqual(await run(`(() => {
    const [range] = CSS.highlights.get('reader-word');
    const p = document.querySelector('.source-paragraph');
    const target = readingMathSelection(p, range);
    return [target.start, target.end, target.text, window.getSelection().isCollapsed];
  })()`), [start, start + 6, 'record', true]);
  assert.deepEqual(await run(`['lookup-title','lookup-basis','lookup-note'].map(id => {
    const n = document.getElementById(id);
    return n.offsetWidth > 0 && n.innerText;
  })`), ['AI 释义', '根据本段用法解释', '记下第二次的结果。']);
  await click('lookup-close');
  await until(() => run("document.getElementById('lookup-panel').hidden"), 'close answer');
  assert.equal(await run("CSS.highlights.has('reader-word')"), false);
  assert.equal(requests.length, 2);

  // Selecting the same occurrence manually reuses the definition. Clearing
  // the system selection must not erase the connection with that occurrence.
  await run(`(() => {
    const p = document.querySelector('.source-paragraph');
    const text = p.lastChild;
    const range = new Range();
    const i = text.data.lastIndexOf('record');
    range.setStart(text, i);
    range.setEnd(text, i + 6);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    document.getElementById('lookup-selection').click();
    getSelection().removeAllRanges();
  })()`);
  await until(() => run("!document.getElementById('lookup-locate').hidden && CSS.highlights.has('reader-word')"),
    'manual word with no active text selection');
  await click('tab-translation');
  assert(await run("document.querySelector('.source-paragraph').hidden"));
  await click('lookup-locate');
  assert.deepEqual(await run(`(() => {
    const original = document.querySelector('.source-paragraph');
    const [range] = CSS.highlights.get('reader-word');
    return [original.offsetHeight > 0, readingMathSelection(original, range), getSelection().isCollapsed];
  })()`), [true, { start, end: start + 6, text: 'record' }, true]);
  await click('lookup-close');
  await until(() => run(`document.getElementById('lookup-panel').hidden
    && document.getElementById('tab-translation').getAttribute('aria-selected') === 'true'`), 'return from locating the word');
  assert.equal(requests.length, 2, 'locating and returning do not send another request');

  await click('tab-parallel');
  await run(`(() => {
    const p = document.querySelector('.source-paragraph');
    const range = new Range();
    range.setStart(p.firstChild, p.firstChild.data.indexOf('For'));
    range.setEnd(p.lastChild, p.lastChild.data.indexOf('we') + 2);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    document.getElementById('lookup-selection').click();
    getSelection().removeAllRanges();
  })()`);
  await until(() => run("!!document.querySelector('.source-paragraph .active-equation')"), 'selected equation');
  assert.equal(requests[2].selection, 'For $x_i$ we');
  assert.deepEqual(await run(`Array.from(CSS.highlights.get('reader-word'), r => r.toString())`), ['For ', ' we']);
  await click('lookup-close');
  await until(() => run("!document.querySelector('.active-equation') && !CSS.highlights.has('reader-word')"), 'clear the full phrase');
  manager.dispose();
  console.log('Point lookup passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
