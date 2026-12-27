'use strict';

// Isolated Electron fixture. No screenshots, credentials or model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');
const dir = process.env.SLIPSTREAM_READING_TEST_WORK
  || fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-recover-pin-'));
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
const js = async (window, code) => {
  try { return await window.webContents.executeJavaScript(code); }
  catch (cause) { throw new Error('Card fixture failed at ' + code.slice(0, 110), { cause }); }
};
const state = window => js(window, 'window.readingPin.act("ready").then(r => r.state)');
function finish(code) {
  pins?.dispose();
  if (!process.env.SLIPSTREAM_READING_TEST_WORK) fs.rmSync(dir, { recursive: true, force: true });
  app.exit(code);
}
setTimeout(() => { console.error('Card recovery timed out'); finish(1); }, 42000).unref();
async function closeFromButton(card, label) {
  // The main process can destroy the renderer before executeJavaScript
  // replies. Observe the actual window, keeping the same bounded wait.
  let failure;
  js(card, 'document.getElementById("close").click()').catch(error => { failure = error; });
  await until(() => {
    if (card.isDestroyed()) return true;
    if (failure) throw failure;
    return false;
  }, label);
}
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
function HiddenWindow(options) {
  const window = new BrowserWindow({ ...options, show: false });
  window.show = window.showInactive = window.focus = () => {};
  return window;
}
// The bridge may be ready before the initial load promise settles. Force its
// rejection on renderer loss while keeping both real navigations intact.
function DelayedFirstLoad(options) {
  const window = new HiddenWindow(options);
  const load = window.loadFile.bind(window);
  window.loadFile = (...args) => {
    window.loadFile = load;
    return new Promise((_, reject) => {
      window.webContents.once('render-process-gone', () => reject(new Error('Interrupted initial navigation')));
      load(...args).catch(reject);
    });
  };
  return window;
}
async function checkStopAndReselect() {
  const { nativeImage } = require('electron');
  const fixture = nativeImage.createFromPath(path.join(__dirname, '../src/shared/reading-setup.png'));
  const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local', screenshotReadingMode: 'image' };
  const destination = { backend: 'on_device', model: 'local', endpoint: '' };
  const attempts = [];
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => settings,
    readScreenshot: args => new Promise(resolve => attempts.push({ ...args, resolve })) });
  assert(pins.openImage({ image: fixture.toDataURL(), destination }).success);
  const card = cards()[0];
  await until(() => js(card, 'Boolean(window.readingPin && document.querySelector("#loading")?.offsetWidth)'), 'reading image');
  const { revision } = await state(card);
  const prepare = payload => js(card, 'window.readingPin.act("prepare-crop",' + JSON.stringify(payload) + ')');
  assert.equal((await prepare({ revision })).success, false);
  assert.equal((await prepare({ revision: revision - 1, stop: true })).success, false);
  settings.activeBackend = 'openai';
  assert.equal((await prepare({ revision, stop: true })).success, false, 'check the destination again before stopping');
  settings.activeBackend = 'on_device';
  assert(!attempts[0].signal.aborted, 'no implicit or stale interruption');
  assert(await js(card, 'Boolean(document.querySelector("#stop-crop")?.offsetWidth)'), 'stop before any translation');
  const stop = async selector => {
    await js(card, 'document.querySelector(' + JSON.stringify(selector) + ').click()');
    await until(() => js(card, 'document.querySelector("#crop-dialog").open && !document.querySelector("#crop-zoom").disabled'), 'stop and select');
    assert.equal((await state(card)).phase, 'stopped');
    assert(attempts.at(-1).signal.aborted);
    assert(await js(card, 'document.querySelector("#crop-submit").disabled'));
    await js(card, 'document.querySelector("#crop-cancel").click()');
    assert(await js(card, 'document.querySelector("#retry").offsetWidth > 0'));
  };
  await stop('#stop-crop');
  const late = { text: 'Old answer.', translation: '迟到的译文。', terms: [] };
  attempts[0].onTranscription(late.text);
  attempts[0].onPreview(late);
  attempts[0].onTranslation(late);
  attempts[0].resolve(late);
  const stopped = await state(card);
  assert.equal(stopped.phase, 'stopped');
  assert.equal(stopped.translation, '');
  assert.equal(stopped.image, attempts[0].image);
  assert(!stopped.canEditSource);
  assert.equal(attempts.length, 1, 'cancel preserves the original without sending it again');
  await js(card, 'document.querySelector("#retry").click()');
  await until(() => attempts.length === 2, 'retry original image');
  assert.equal(attempts[1].image, attempts[0].image);
  assert.equal(attempts[1].transcribedText, undefined);
  attempts[1].onTranscription('Correct image.');
  await js(card, 'document.querySelector("#tab-image").click()');
  await until(() => js(card, 'document.querySelector("#original [data-crop-open]").innerText === "停止并重选"'), 'stop on image tab');
  await stop('#original [data-crop-open]');
  attempts[1].resolve(late);
  assert((await state(card)).canEditSource);
  await js(card, 'document.querySelector("#retry").click()');
  await until(() => attempts.length === 3, 'retry known text');
  assert.equal(attempts[2].transcribedText, 'Correct image.');
  assert(!(await state(card)).canStopForCrop);
  attempts[2].resolve({ text: 'Correct image.', translation: '正确的图片。', terms: [] });
  await until(async () => (await state(card)).phase === 'done', 'translation after stop');
  assert.equal((await state(card)).translation, '正确的图片。');
  assert.equal(cards().length, 1);
  settings.activeBackend = 'openai';
  assert(pins.openImage({ image: fixture.toDataURL(), destination: { ...destination, backend: 'openai' } }).success);
  const external = cards().find(w => w !== card);
  await until(() => js(external, 'Boolean(window.readingPin && document.querySelector("#loading")?.offsetWidth)'), 'external image');
  assert(!(await state(external)).canStopForCrop);
  assert(!await js(external, 'document.getElementById("stop-crop").offsetWidth'));
  assert(!await js(external, 'window.readingPin.act("ready").then(({state}) => window.readingPin.act("prepare-crop", { revision: state.revision, stop: true })).then(r => r.success)'));
  assert(!attempts.at(-1).signal.aborted);
  attempts.at(-1).resolve(late);
  pins.dispose();
  console.log('Stopped active image read, ignored late answers and resumed the right image or recognized text.');
}
async function checkFormulaRecovery() {
  const { nativeImage } = require('electron');
  const fixture = nativeImage.createFromPath(path.join(__dirname, '../src/shared/reading-setup.png'));
  const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local', screenshotReadingMode: 'image' };
  const destination = { backend: 'on_device', model: 'local', endpoint: '' };
  const attempts = [];
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => settings,
    readScreenshot: async ({ image }) => {
      attempts.push(image);
      if (attempts.length === 1) throw new Error('formula-ocr-timeout');
      if (attempts.length === 2) throw new Error('formula-worker-failed');
      return { text: 'A short formula.', translation: '一个短公式。', terms: [] };
    } });
  assert(pins.openImage({ image: fixture.toDataURL(), destination }).success);
  const card = cards()[0];
  for (const [index, expected] of [/超时/u, /意外中断/u].entries()) {
    await until(async () => (await state(card)).phase === 'error' && js(card, 'document.querySelector("#retry")?.offsetWidth'),
      'original image recovery');
    assert.match(await js(card, 'document.getElementById("notice").innerText'), expected);
    assert.equal(attempts.length, index + 1, 'no silent retries');
    assert(await js(card, 'document.getElementById("notice-image").offsetWidth > 0'));
    assert(await js(card, 'document.getElementById("retry-crop").offsetWidth > 0'));
    await js(card, 'document.getElementById("retry-crop").click()');
    await until(() => js(card, 'document.getElementById("crop-dialog").open'), 'reselect after interrupted formula pass');
    await js(card, 'document.getElementById("crop-cancel").click()');
    await until(() => js(card, '!document.getElementById("crop-dialog").open'), 'cancel reselect and keep this card');
    assert.equal(attempts.length, index + 1);
    await js(card, 'document.getElementById("retry").click()');
    await until(() => attempts.length === index + 2, 'one explicit retry');
  }
  await until(async () => (await state(card)).phase === 'done', 'reading recovered');
  assert.equal(new Set(attempts).size, 1, 'preserve the original region across retries');
  assert.equal((await state(card)).translation, '一个短公式。');
  pins.dispose();
  console.log('Formula recovery passed: timeout, interrupted worker, original pixels and explicit retry.');
}
// Reopen the stored PNG without another system capture, and keep the first card intact.
async function checkImageRecovery() {
  const { nativeImage } = require('electron');
  const fixture = nativeImage.createFromPath(path.join(__dirname, '../src/shared/reading-setup.png'));
  const images = [], requests = [];
  const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local', screenshotReadingMode: 'image' };
  const destination = { backend: 'on_device', model: 'local', endpoint: '' };
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => settings,
    readScreenshot: async ({ image }) => {
      images.push(nativeImage.createFromDataURL(image));
      if (images.length === 1) throw new Error('reading-image-no-text');
      return { text: 'Figure 3. An example.', translation: '图 3 显示了示例。', captionOnly: true, terms: [] };
    },
    processReadingText: async request => {
      requests.push(request);
      return { lookup: { meaning: '图注仅说明这是一个例子。' } };
    } });
  assert(pins.openImage({ image: fixture.toDataURL(), destination }).success);
  const original = cards()[0];
  const invoke = (action, payload) => js(original,
    'window.readingPin.act(' + JSON.stringify(action) + ',' + JSON.stringify(payload) + ')');
  await until(() => js(original, 'Boolean(window.readingPin && document.querySelector("#retry")?.offsetWidth)'), 'failed picture');
  const { revision } = await state(original);
  assert.equal(images.length, 1);
  const region = { x: 3, y: 4, width: 84, height: 60 };
  assert.equal((await invoke('apply-crop', { region })).success, false);
  const previous = await invoke('prepare-crop', { revision });
  assert.match(previous.description, /仅在这台 Mac/u);
  await invoke('cancel-crop', { ticket: previous.ticket });
  assert.equal((await invoke('apply-crop', { ticket: previous.ticket, region })).success, false);
  const changed = await invoke('prepare-crop', { revision });
  settings.activeModel = 'different';
  assert.equal((await invoke('apply-crop', { ticket: changed.ticket, region })).errorCode, 'reading-destination-changed');
  settings.activeModel = 'local';
  const fresh = await invoke('prepare-crop', { revision });
  assert.equal((await invoke('apply-crop', { ticket: fresh.ticket })).errorCode, 'reading-invalid-crop');
  assert.equal(images.length, 1);
  const read = await invoke('apply-crop', { ticket: fresh.ticket, region, image: 'untrusted' });
  assert(read.pinned);
  assert.equal((await invoke('apply-crop', { ticket: fresh.ticket, region })).success, false);
  assert.equal(images.length, 2);
  assert(images[1].toBitmap().equals(fixture.crop(region).toBitmap()));
  const child = cards().find(w => w !== original);
  await until(() => js(child, 'Boolean(document.querySelector("#figure-preview")?.offsetWidth)'), 'original figure alongside caption');
  assert.match(await js(child, 'document.body.innerText'), /仅依据图注/u);
  await js(child, 'document.querySelector(".clarify-paragraph").click()');
  await until(() => requests.length === 1, 'caption explanation');
  assert.equal(requests[0].captionOnly, true);
  assert.equal(requests[0].text, 'Figure 3. An example.');
  assert.equal(requests[0].image, undefined);
  assert.equal((await state(original)).phase, 'error');
  assert.equal(cards().length, 2, 'the original selection remains available');
  await js(original, 'document.getElementById("retry-crop").click()');
  await until(() => js(original, '!!document.querySelector("#crop-dialog[open]")'), 'reselect dialog');
  assert(await js(original, 'document.getElementById("crop-submit").disabled'));
  await js(original, 'document.getElementById("crop-cancel").click()');
  assert(!await js(original, 'document.getElementById("crop-dialog").open'));
  assert.equal(images.length, 2, 'only an explicit valid selection can initiate a request');
  const reselect = async () => {
    await js(original, 'document.querySelector("#retry-crop").click()');
    await until(() => js(original, 'document.querySelector("#crop-dialog").open && !document.querySelector("#crop-zoom").disabled'), 'loaded original');
  };
  await reselect();
  const adjust = key => js(original, 'document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: '
    + JSON.stringify(key) + ', cancelable: true, bubbles: true }))');
  await js(original, 'document.getElementById("crop-scroll").focus()');
  await adjust('Enter');
  assert.equal(await js(original, 'document.activeElement.id'), 'crop-box');
  const coordinates = () => js(original, 'Object.fromEntries(Array.from(document.querySelectorAll("#crop-exact input"), f => [f.name, f.valueAsNumber]))');
  const initial = await coordinates();
  await adjust(' ');
  await adjust('ArrowDown');
  assert.deepEqual(await coordinates(), { ...initial, y: initial.y + 1, height: initial.height - 1 });
  assert.equal(images.length, 2, 'keyboard adjustments stay in the preview');
  await js(original, 'document.querySelector("#crop-cancel").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))');
  await pause(80);
  assert(!original.isDestroyed(), 'Esc cancels the crop without closing the card');
  assert(!await js(original, 'document.getElementById("crop-dialog").open'));
  await reselect();
  const enter = rect => js(original, '(() => { const r = ' + JSON.stringify(rect)
    + '; for (const field of document.querySelectorAll("#crop-exact input")) { field.value = r[field.name]; field.dispatchEvent(new Event("input")); } return !document.querySelector("#crop-submit").disabled; })()');
  assert(!await enter({ x: 0, y: 0, ...fixture.getSize() }), 'whole image is never a crop');
  assert(!await enter({ ...region, width: 5 }), 'a missed click must stay inactive');
  assert(await enter(region));
  const view = await js(original, `(() => {
    const picture = document.getElementById('crop-image');
    const width = picture.getBoundingClientRect().width;
    document.getElementById('crop-zoom').click();
    const enlarged = picture.getBoundingClientRect().width;
    document.getElementById('crop-fit')?.click();
    return [width, enlarged, picture.getBoundingClientRect().width];
  })()`);
  assert(view[1] > view[0] && view[2] === view[0], 'return to fit without losing selection');
  assert(!await js(original, 'document.getElementById("crop-submit").disabled'));
  original.setSize(280, 220);
  await until(() => js(original, 'innerHeight <= 221'), 'short reselect window');
  assert(await js(original, `['crop-submit', 'crop-cancel', 'crop-zoom'].every(id => {
    const b = document.getElementById(id).getBoundingClientRect();
    return b.left >= 0 && b.right <= innerWidth + 1 && b.top >= 0 && b.bottom <= innerHeight + 1;
  })`), 'the smallest reading card shows confirm, cancel and zoom while the contents scroll');
  original.setSize(460, 520);
  settings.activeModel = 'other';
  await js(original, 'document.querySelector("#crop-submit").click()');
  await until(() => js(original, '!document.querySelector("#crop-error").hidden'), 'service changed warning');
  assert.equal(images.length, 2);
  assert(await js(original, 'document.getElementById("crop-submit").disabled'));
  await js(original, 'document.querySelector("#crop-cancel").click()');
  settings.activeModel = 'local';
  await reselect();
  assert(await enter(region));
  await js(original, 'document.querySelector("#crop-submit").click()');
  await until(() => images.length === 3 && js(original, '!document.getElementById("crop-dialog").open'), 'keyboard crop delivered');
  assert(images[2].toBitmap().equals(fixture.crop(region).toBitmap()));
  console.log('Card image recovery passed: immutable pixels, destination, cancellation, scope and independent windows.');
}
async function checkConditionAnswer() {
  const { createReadingProcessor } = require('../src/main/reading-service');
  const text = 'A machine runs only if the cover is closed.';
  const question = '盖子合上就一定会运行吗？';
  let calls = 0;
  const processQuestion = createReadingProcessor(async (...args) => {
    assert.equal(args[9].task, 'condition');
    calls++;
    return JSON.stringify({ first: '机器在运转', second: '盖子合上了' });
  });
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    processReadingText: async request => request.kind === 'translate'
      ? { translation: '只有盖子合上，机器才运转。', terms: [] } : processQuestion(request) });
  assert(pins.openText(text).success);
  const card = cards()[0], run = code => js(card, code);
  const click = selector => run(`document.querySelector('${selector}').click()`);
  await until(async () => (await state(card)).phase === 'done' && card.getBounds().height < 480, 'short rule');
  await click('.ask-paragraph');
  await until(async () => (await state(card)).lookupStatus === 'composing', 'ask about a condition');
  await run(`document.getElementById('clarify-question').value=${JSON.stringify(question)}; document.getElementById('clarify-form').requestSubmit()`);
  await until(async () => (await state(card)).lookupStatus === 'done', 'condition ready');
  assert.equal((await state(card)).lookup.conditionFact, 'translated');
  assert(await run('document.getElementById("check-direction").hidden'), 'omit the repeated direction warning');
  assert.match(await run('document.getElementById("lookup-meaning").innerText'), /只知道「盖子合上了」还不够/u);
  await click('#clarify-compare');
  assert.equal(await run('document.getElementById("clarify-source").innerText'), text);
  assert.equal(await run('document.getElementById("clarify-source").dataset.assume'), 'left');
  await click('#lookup-body .condition-check button:last-child');
  assert.equal(await run('document.getElementById("clarify-source").dataset.assume'), 'right');
  await click('#clarify-compare');
  assert(await run('document.getElementById("clarify-source").hidden'));
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'return to translation');
  assert.equal(calls, 1);
  await closeFromButton(card, 'close short rule');
  console.log('Condition answer, exact source and reverse implication use just one request.');
}

async function checkDirectQuestions() {
  const rangeSource = 'Each parcel must weigh less than nine pounds.';
  const rangeTranslation = '每个包裹重量不得超过九磅。';
  const excerpt = 'The first room opens at nine. The other room opens at 10:00 am.';
  const first = '第一间几点开？', follow = '那另一间呢？';
  const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' };
  const requests = [];
  let copied;
  let failNext = false;
  const gate = {};
  pins = createReadingPins({ BrowserWindow: HiddenWindow, ipcMain, screen, getMainWindow: () => null,
    referenceStore: { read: async () => ({ papers: [], activePaperId: null }) },
    getSettings: () => ({ ...settings }),
    copyText: text => { copied = text; },
    processReadingText: async request => {
      if (request.kind === 'translate') return request.text === rangeSource
        ? { translation: rangeTranslation, terms: [], scopeNotice: '另有提示' }
        : { translation: '第一间九点开。另一间十点开。', terms: [] };
      requests.push(request);
      if (gate.pending) return gate.pending;
      if (failNext) { failNext = false; throw new Error('reading-invalid-output'); }
      return { lookup: { meaning: request.previous ? '十点。' : '九点。' } };
    } });
  assert(pins.openText(excerpt).success);
  const card = cards()[0];
  const run = code => js(card, code);
  const enabled = id => run(`!!document.getElementById('${id}').checked`);
  const click = selector => run(`document.querySelector('${selector}').click()`);
  const ready = status => until(async () => (await state(card)).lookupStatus === status, 'direct question ' + status);
  const ask = q => run(`document.getElementById('clarify-question').value=${JSON.stringify(q)};document.getElementById('clarify-form').requestSubmit()`);
  await until(async () => (await state(card)).phase === 'done', 'translated paragraph');
  assert.equal(await run('document.querySelector(".source-times span").textContent'), '10:00 am → 10:00');
  assert.equal((await state(card)).translation, '第一间九点开。另一间十点开。', 'time hints never enter translation or copy data');
  await until(() => run('document.getElementById("documents").offsetWidth > 0'), 'document tools');
  await until(() => card.getBounds().height < 500, 'first automatic fit');
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const brief = await run(`(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const text = box('.translation-paragraph'), ask = box('.ask-paragraph');
    const tab = box('#tab-translation'), size = box('#appearance'), close = box('#close');
    return {
      readsFirst: text.bottom <= ask.top,
      usable: ask.width > 0 && ask.bottom <= box('#scroll-area').bottom,
      compact: box('#scroll-area').bottom - ask.bottom <= 40,
      sharesRow: [size, close].every(r => r.top < tab.bottom && r.bottom > tab.top && r.left >= tab.right)
        && tab.top < 20 && close.right <= innerWidth,
    };
  })()`);
  assert.deepEqual(brief, { readsFirst: true, usable: true, compact: true, sharesRow: true },
    'a short translation and its actions should fit under a single row of reading tools');
  const compactHeight = card.getBounds().height;
  await click('.ask-paragraph');
  await ready('composing');
  await until(() => run('document.activeElement.id === "clarify-question"'), 'keyboard focus');
  const writingHeight = card.getBounds().height;
  assert(writingHeight > compactHeight && writingHeight - compactHeight <= 150,
    'make room for the input without covering the space for a full answer');
  assert(await run(`(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const input = box('#clarify-form'), controls = box('.segment-tools');
    return input.bottom <= box('footer').top && controls.bottom <= box('#lookup-panel').top + 1
      && input.top - controls.bottom < 90;
  })()`), 'the paragraph and input must be adjacent and visible before sending');
  await click('#clarify-compare');
  assert.equal(await run('document.getElementById("clarify-source").innerText'), excerpt);
  assert.equal(requests.length, 0, 'composing and comparing must not call a model');
  await ask(first);
  await ready('done');
  assert(card.getBounds().height > writingHeight, 'expand after submission');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].question, first);
  assert.equal(requests[0].previous, undefined);
  assert(await enabled('include-turn'));
  const fit = async () => {
    assert(await run(`(() => {
      const box = document.getElementById('include-turn').getBoundingClientRect();
      const label = document.getElementById('turn-label').getBoundingClientRect();
      return box.width > 8 && box.width < 24 && label.left - box.right < 12
        && label.right < innerWidth && document.documentElement.scrollWidth <= innerWidth;
    })()`), 'the option and its label must stay together on screen');
  };
  await fit();
  failNext = true;
  await ask(follow);
  await ready('error');
  assert.deepEqual(requests[1].previous, { question: first, answer: '九点。' });
  assert.equal(await run('document.getElementById("clarify-question").value'), follow);
  assert(await enabled('include-turn'));
  await click('#lookup-retry');
  await ready('done');
  assert.deepEqual(requests[2].previous, requests[1].previous);
  card.setContentSize(304, 482);
  await until(() => run('innerWidth <= 314'), 'narrow card');
  assert(await run(`(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const tab = box('#tab-translation'), size = box('#appearance'), docs = box('#documents');
    return [size, box('#close')].every(r => r.width > 0 && r.top < tab.bottom && r.bottom > tab.top)
      && docs.width > 0 && docs.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
  })()`), 'a narrow text card keeps reading controls together');
  for (const [trigger, id] of [['appearance', 'larger'], ['documents', 'paper-select']]) {
    await click('#' + trigger);
    assert(await run(`(() => {
      const node = document.getElementById('${id}');
      const r = node.getBoundingClientRect();
      return r.width >= 24 && r.height >= 24 && r.left >= 0 && r.right <= innerWidth
        && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })()`), 'the compact control must open a reachable ' + id);
    await click('#' + trigger);
  }
  await fit();
  await click('#previous-turn summary');
  assert.match(await run('document.getElementById("previous-turn").innerText'), /第一间几点开？/);
  await recover(card);
  await click('#include-turn');
  await ask(follow);
  await ready('done');
  assert.equal(requests.length, 4, 'attached and unattached answers must not share a cache key');
  assert.equal(requests[3].previous, undefined);
  assert(!(await state(card)).lookup.previousTurn);
  await ask(first);
  await ready('done');
  assert.equal(requests[4].previous.question, follow);
  pins.invalidateProcessing();
  settings.activeBackend = 'deepseek';
  await until(async () => (await state(card)).lookupDestination.includes('DeepSeek'), 'refreshed destination');
  const cleared = (await state(card)).lookup;
  assert(!cleared.reply && !cleared.previousTurn);
  assert(await run('document.getElementById("turn-option").hidden'));
  await ask(first);
  await ready('done');
  assert.equal(requests[5].previous, undefined);
  assert(!await enabled('include-turn'), 'sending to an external service requires explicit opt-in');
  await click('#include-turn');
  await ask(follow);
  await ready('done');
  assert.equal(requests[6].previous.question, first);
  assert(!await enabled('include-turn'), 'permission applies to one external question only');
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'dismiss');
  await click('.ask-paragraph');
  await ready('composing');
  assert(await run('document.getElementById("turn-option").hidden'));
  assert.equal(requests.length, 7);
  await run(`document.getElementById('clarify-question').value='没写完';
    document.getElementById('clarify-question').dispatchEvent(new Event('input'))`);
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'dismiss draft');
  await click('.ask-paragraph');
  await ready('composing');
  assert.equal(await run('document.getElementById("clarify-question").value'), '没写完');
  assert.equal(requests.length, 7);
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'clear paragraph');
  card.setContentSize(280, 295);
  await until(() => run('innerWidth <= 286 && innerHeight <= 300'), 'compact card');
  const beforeSelection = await run('document.querySelector(".translation-paragraph").getBoundingClientRect().top');
  await run(`(() => {
    const p = document.querySelector('.translation-paragraph');
    const n = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
    const range = new Range();
    range.setStart(n, n.textContent.lastIndexOf('十点'));
    range.setEnd(n, n.textContent.lastIndexOf('十点') + 2);
    const selection = window.getSelection();
    selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  assert(await run('!document.getElementById("selection-bar").hidden'));
  const box = await run(`(() => {
    const p = document.querySelector('.translation-paragraph').getBoundingClientRect();
    const action = document.getElementById('selection-bar').getBoundingClientRect();
    const rect = getSelection().getRangeAt(0).getBoundingClientRect();
    return { top: p.top, bottom: p.bottom, actionTop: action.top, actionBottom: action.bottom,
      hit: !!document.elementFromPoint(rect.x + 2, rect.y + rect.height / 2)?.closest('.translation-paragraph') };
  })()`);
  assert(box.hit && (box.actionTop >= box.bottom || box.actionBottom <= box.top)
    && Math.abs(box.top - beforeSelection) < 2, 'selection must not hide the words or move them: ' + JSON.stringify({ beforeSelection, ...box }));
  assert.equal(await run('document.getElementById("ask-selection").getAttribute("aria-label")'), '问这一处，直接问选中的中文');
  await click('#ask-selection');
  await ready('composing');
  assert.equal((await state(card)).lookup.quote, '十点');
  assert.equal(await run('document.getElementById("clarify-question").value'), '');
  assert.equal(requests.length, 7);
  const selectionQuestion = '是哪一间？';
  await ask(selectionQuestion);
  await ready('done');
  assert.deepEqual(requests[7].focus, { translation: '第一间九点开。另一间十点开。', start: 10, end: 12 });
  assert.equal(requests[7].question, selectionQuestion);
  assert.equal(requests[7].previous, undefined);
  assert.match(await run('document.getElementById("clarify-focus").innerText'), /十点/);
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'clear translated phrase');
  await click('.source-toggle');
  const selectRoom = () => run(`(() => {
    const node = document.querySelector('.source-paragraph').firstChild;
    const start = node.textContent.lastIndexOf('room');
    window.getSelection().setBaseAndExtent(node, start + 4, node, start);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  await selectRoom();
  assert(await run('!document.getElementById("ask-selection").hidden'), 'a question can start directly on English');
  assert.equal(await run('document.getElementById("ask-selection").getAttribute("aria-label")'), '问这一处，直接问选中的英文');
  await click('#ask-selection');
  await ready('composing');
  assert.equal(requests.length, 8);
  assert.equal(await run('document.getElementById("lookup-title").textContent'), '问选中的英文');
  await click('#clarify-compare');
  assert.equal(await run('document.getElementById("clarify-source").innerText'), excerpt);
  assert.equal(await run('document.querySelector("#clarify-source mark").previousSibling.textContent'), excerpt.slice(0, excerpt.lastIndexOf('room')));
  await ask(selectionQuestion);
  await ready('done');
  assert.deepEqual(requests[8].focus, { original: true, start: excerpt.lastIndexOf('room'), end: excerpt.lastIndexOf('room') + 4 });
  assert(!await enabled('include-turn'));
  assert.equal(await run('document.getElementById("clarify-focus").textContent'), '选中的英文「room」');
  await click('#include-turn');
  await ask(follow);
  await ready('done');
  assert.equal(requests[9].previous.question, selectionQuestion);
  await click('#lookup-close');
  await until(async () => !(await state(card)).lookup, 'clear English selection');
  await selectRoom();
  await click('#lookup-selection');
  await ready('done');
  assert.equal(requests[10].kind, 'lookup');
  assert(await run('!document.getElementById("clarify-form").hidden'), 'a term can be questioned without selecting it again');
  await ask(first);
  await ready('done');
  assert.deepEqual(requests[11].focus, requests[8].focus);
  assert.equal(requests[11].previous, undefined, 'never attach a saved or generated definition');
  assert.equal(requests.length, 12);
  card.emit('will-resize', {}, card.getBounds());
  card.setContentSize(320, 407);
  await until(() => run('Math.abs(innerWidth - 320) <= 3 && Math.abs(innerHeight - 407) <= 3'), 'manually shortened window');
  assert(await run('!!document.getElementById("documents").offsetWidth'));
  await click('#clarify-compare');
  assert(await run(`(() => {
    const mark = document.querySelector('#clarify-source mark');
    const answer = document.getElementById('lookup-meaning');
    return [mark, answer, document.getElementById('clarify-question')].every(el => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }) && !document.getElementById('clarify-focus').offsetHeight;
  })()`), 'compare the highlighted occurrence and short answer without scrolling or a duplicate label');
  await run('document.getElementById("clarify-question").value="这行的时间呢？"');
  await click('#tab-translation');
  assert(await run('document.getElementById("clarify-source").hidden && !!document.getElementById("scroll-area").offsetHeight'),
    'return to the text with one click');
  assert.equal(await run('document.getElementById("clarify-question").value'), '这行的时间呢？');
  await click('#clarify-compare');
  assert(await run(`(() => {
    const button = document.getElementById('clarify-compare');
    const field = document.getElementById('clarify-question');
    button.focus();
    const press = opts => !document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
      { bubbles: true, cancelable: true, key: 'Enter', ...opts }));
    return !press({ metaKey: true, isComposing: true }) && document.activeElement === button
      && press({ metaKey: true }) && document.activeElement === field
      && press({ ctrlKey: true, repeat: true }) && field.value === '这行的时间呢？';
  })()`), 'the shortcut only moves to the current draft, never sends it or interrupts composition');
  assert.equal(requests.length, 12, 'changing the comparison layout sends nothing');
  assert(await run(`(() => {
    const body = document.getElementById('lookup-body');
    body.scrollTop = body.scrollHeight;
    const isVisible = el => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 5));
    };
    return [document.getElementById('lookup-meaning'), document.getElementById('clarify-question'),
      document.querySelector('#clarify-form button'), document.getElementById('copy'),
      document.querySelector('#processing-info summary')].every(isVisible);
  })()`), 'the answer, composer and footer must remain reachable together');
  await checkComparisonQuestions({ card, run, click, ready, ask, requests, gate });
  await checkWideComparison(card);
  const open = cards();
  assert(pins.openText(rangeSource).success);
  const parcel = cards().find(w => !open.includes(w));
  await until(async () => (await state(parcel)).phase === 'done', 'translated boundary');
  assert.equal((await state(parcel)).translation, rangeTranslation);
  await until(() => js(parcel, `document.querySelector('.translation-paragraph')?.textContent === ${JSON.stringify(rangeTranslation)}`),
    'rendered boundary translation');
  // Replay a delayed in-progress snapshot on the real push channel, in
  // the same revision. Wait for its delivery before checking the page.
  const latest = await state(parcel);
  assert(Number.isSafeInteger(latest.viewSequence));
  await js(parcel, `void window.readingPin.subscribe(value => {
    if (value.viewSequence === 1) window.receivedOldState = true;
  })`);
  parcel.webContents.send('reading-pin:state', {
    ...latest, viewSequence: 1, phase: 'translating', translation: '',
    segments: latest.segments.map(item => ({ ...item, translation: '', status: 'translating', scopeNotice: '' })),
  });
  await until(() => js(parcel, 'window.receivedOldState'), 'delayed translation delivered');
  assert(await js(parcel, `(() => {
    const note = document.querySelector('.boundary-notice');
    return note?.offsetHeight > 0 && note.innerText.includes('less than nine')
      && document.querySelector('.scope-notice')?.innerText === '另有提示'
      && note.innerText.includes('< 9') && note.innerText.includes('不含 9')
      && document.querySelector('.translation-paragraph').textContent === ${JSON.stringify(rangeTranslation)};
  })()`), 'mark the original limit beside a conflicting translation without rewriting its text');
  await js(parcel, 'document.getElementById("copy").click()');
  await until(() => copied === rangeTranslation, 'only the unmodified translation is copied');
  console.log('Direct questions passed: no speculative calls, previous answer, retry, recovery, scope and per-request consent.');
}

async function checkWideComparison(previous) {
  const passage = 'Consider the following expression for a sum of several terms, '
    + 'where the first term has been repeated several times and each term has been written out in full. '
    + '$$' + 'x+'.repeat(40) + 'y\\tag{2}$$';
  assert(pins.openText(passage).success);
  const card = cards().find(w => w !== previous);
  const run = code => js(card, code);
  await until(async () => (await state(card)).phase === 'done', 'wide source');
  await run('document.getElementById("tab-parallel").click()');
  await until(() => run('!!document.querySelector(".source-paragraph .math-scroll")'), 'formula paragraph');
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  assert(await run(`(() => {
    const ask = document.querySelector('.ask-paragraph').getBoundingClientRect();
    return ask.height > 0 && ask.bottom <= document.querySelector('.source-paragraph').getBoundingClientRect().top;
  })()`), 'a long paragraph should offer direct questions before the source');
  await run('document.getElementById("tab-translation").click()');
  await run('document.querySelector(".ask-paragraph").click()');
  await until(async () => (await state(card)).lookupStatus === 'composing', 'wide source question');
  card.emit('will-resize', {}, card.getBounds());
  card.setContentSize(300, 335);
  await until(() => run('innerWidth <= 310 && innerHeight <= 345'), 'narrow formula comparison');
  await run('document.getElementById("clarify-compare").click()');
  await until(() => run('!!document.querySelector("#clarify-source .math-scroll")'), 'tagged comparison');
  assert(await run(`(() => {
    const source = document.getElementById('clarify-source');
    const cue = document.querySelector('#lookup-body .math-scroll-hint');
    if (!cue?.offsetWidth) return false;
    const line = source.querySelector('.math-scroll');
    const right = cue.querySelector('button[aria-label^="向右"]');
    const left = cue.querySelector('button[aria-label^="向左"]');
    if (!left.disabled || right.disabled || line.scrollLeft || source.scrollHeight <= source.clientHeight) return false;
    right.click();
    if (line.scrollLeft <= 0 || left.disabled || source.scrollTop <= 0) return false;
    const box = line.getBoundingClientRect();
    if (!line.contains(document.elementFromPoint(box.x + 10, box.y + box.height / 2))) return false;
    left.click();
    return left.disabled && line.scrollLeft === 0;
  })()`), 'comparison must bring a long formula into view and pan it both ways');
  const offset = await run(`(() => {
    document.querySelector('#lookup-body button[aria-label^="向右"]').click();
    const source = document.getElementById('clarify-source');
    const offset = source.querySelector('.math-scroll').scrollLeft;
    getSelection().setBaseAndExtent(source.firstChild, 0, source.firstChild, 8);
    document.dispatchEvent(new Event('selectionchange'));
    document.getElementById('ask-selection').click();
    return offset;
  })()`);
  await until(() => run('!!document.getElementById("lookup-back").offsetWidth'), 'child question');
  await run('document.getElementById("lookup-back").click()');
  await until(() => run('!!document.querySelector("#clarify-source .math-scroll")'), 'return to equation');
  assert(offset > 0);
  assert.equal(await run('document.querySelector("#clarify-source .math-scroll").scrollLeft'), offset,
    'asking within a comparison should not lose the horizontal position in the formula');
  await run('document.getElementById("clarify-compare").click()');
  assert(await run('!document.querySelector("#lookup-body .math-scroll-hint").offsetWidth'));
}

async function checkComparisonQuestions({ card, run, click, ready, ask, requests, gate }) {
  const outer = await state(card);
  const before = requests.length, previousFocus = requests.at(-1).focus;
  const excerpt = outer.segments[0].source;
  assert.equal(await run('document.getElementById("status").textContent'), '划选原文可查词或提问');
  const originalId = outer.lookup.reply.id;
  const draft = '接着问原来那一处';
  await run(`(() => {
    const field = document.getElementById('clarify-question');
    field.value = ${JSON.stringify(draft)};
    field.dispatchEvent(new Event('input'));
    const node = document.querySelector('#clarify-source mark').firstChild;
    getSelection().setBaseAndExtent(node, 4, node, 1);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  assert(await run('!!document.getElementById("ask-selection").offsetWidth'), 'use the comparison without finding the excerpt again');
  assert.equal(await run('document.getElementById("selection-preview").textContent'), 'oom',
    'a selection inside a highlighted word is not an entire formula');
  const sourceTop = () => run('document.querySelector("#clarify-source mark").getBoundingClientRect().top');
  await run(`(() => {
    document.getElementById('lookup-body').scrollTop = 12;
    const node = document.querySelector('#clarify-source mark').previousSibling;
    const start = node.textContent.indexOf('room');
    getSelection().setBaseAndExtent(node, start, node, start + 4);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
  const position = await sourceTop();
  await click('#ask-selection');
  await ready('composing');
  assert.equal(requests.length, before, 'choosing a new focus does not submit');
  assert.equal(await run('document.getElementById("clarify-question").value'), '');
  assert(await run('!!document.getElementById("lookup-back").offsetWidth'));
  await ask('按这一段的说法，这里说的那间房究竟是几点才开始开放的？');
  await ready('done');
  assert(await run(`(() => {
    const answer = document.getElementById('lookup-meaning');
    const rect = answer.getBoundingClientRect();
    return answer.contains(document.elementFromPoint(rect.left + 6, rect.top + 12));
  })()`), 'a small card must not make readers scroll past their question before seeing the answer');
  assert.equal(requests.at(-1).focus.start, excerpt.indexOf('room'));
  assert.equal(requests.at(-1).previous, undefined);
  assert.equal(requests.at(-1).text, excerpt);
  await click('#lookup-back');
  await until(() => run('!!document.getElementById("clarify-source").offsetWidth'), 'return to original comparison');
  assert(Math.abs(await sourceTop() - position) < 2, 'return to the same line inside the scrolled comparison');
  const parent = await state(card);
  assert.equal(parent.lookup.question, outer.lookup.question);
  assert.equal(parent.lookup.meaning, outer.lookup.meaning);
  assert.deepEqual(parent.lookup.originalRange, outer.lookup.originalRange);
  assert.notEqual(parent.lookup.reply.id, originalId);
  assert.equal(await run('document.getElementById("clarify-question").value'), draft);
  assert.equal(requests.length, before + 1, 'return is local');
  assert(!await run('document.getElementById("lookup-back").offsetWidth'));
  await ask('现在是哪一个？');
  await ready('done');
  assert.deepEqual(requests.at(-1).focus, previousFocus, 'the restored question uses the original occurrence');
  assert.equal(requests.at(-1).previous, undefined, 'do not attach an answer implicitly after returning');
  const selectFirst = async () => {
    if (await run('document.getElementById("clarify-source").hidden')) await click('#clarify-compare');
    await run(`(() => {
      const source = document.getElementById('clarify-source');
      source.focus();
      const node = source.firstChild, start = node.textContent.indexOf('first');
      getSelection().setBaseAndExtent(node, start, node, start + 5);
      document.dispatchEvent(new Event('selectionchange'));
    })()`);
  };
  const child = () => run('document.getElementById("lookup-back").offsetWidth > 0');
  await selectFirst();
  await click('#lookup-selection');
  await ready('done');
  assert.equal(requests.at(-1).selection, 'first');
  assert(await child(), 'term lookup from a comparison retains a return path');
  await click('#lookup-back');
  await until(() => run('!document.getElementById("clarify-source").hidden'), 'restore after lookup');
  await selectFirst();
  const enter = (options = {}) => run(`(() => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true,
      ...${JSON.stringify(options)} });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  for (const option of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey', 'isComposing', 'repeat']) {
    assert.equal(await enter({ [option]: true }), false, 'do not take ' + option);
  }
  assert.equal(await enter(), true, 'Return on selected English opens a blank question');
  await ready('composing');
  await until(() => run('document.activeElement.id === "clarify-question"'), 'selection shortcut focus');
  assert.equal((await state(card)).lookup.quote, 'first');
  assert.equal(requests.length, before + 3);
  await run('document.activeElement.value = "草稿"');
  assert(await enter({ repeat: true }), 'holding Return must not send a draft');
  assert.equal(await enter(), false, 'a new Return in the input still belongs to the form');
  assert.equal(requests.length, before + 3);
  const queued = Promise.withResolvers();
  gate.pending = queued.promise;
  await ask('请解释这里。');
  await ready('loading');
  const active = await state(card);
  const stale = { revision: active.revision, lookupSequence: active.lookupSequence - 1 };
  assert.equal(await run(`window.readingPin.act('return-comparison',${JSON.stringify(stale)})`), false);
  assert(!requests.at(-1).signal.aborted);
  await click('#lookup-back');
  await ready('done');
  assert(requests.at(-1).signal.aborted);
  gate.pending = null;
  queued.resolve({ lookup: { meaning: '旧响应' } });
  await pause(50);
  assert.equal((await state(card)).lookup.question, '现在是哪一个？');
  assert(!(await child()));
  await selectFirst();
  await click('#ask-selection');
  await ready('composing');
  assert(await child());
  pins.invalidateProcessing();
  await until(async () => !await child(), 'discard comparison when settings change');
  assert.equal(requests.length, before + 4);
  console.log('In-place comparison passed: selection, shortcut, return, drafts and stale replies.');
}

app.whenReady().then(async () => {
  app.dock?.hide();
  const jobs = [], errors = [];
  const text = 'Updates appear after the device reconnects.';
  const result = { translation: '设备重新联网后才会显示更新。', terms: [] };
  pins = createReadingPins({ BrowserWindow: DelayedFirstLoad, ipcMain, screen, getMainWindow: () => null,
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
  await until(() => !a.webContents.isLoadingMainFrame(), 'initial renderer');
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
  await closeFromButton(b, 'explicit close');
  assert(jobs[3].options.signal.aborted);
  jobs[3].resolve({ lookup: { meaning: '迟到的回复。' } });
  await pause(350);
  assert.equal(cards().length, 0, 'an explicit close must never reopen a card');
  assert.equal(errors.length, 1);
  console.log('Card recovery passed: in-flight and completed work, selection, no duplicate request, bounded restart, explicit close.');
  pins.dispose();
  await checkDirectQuestions();
  pins.dispose();
  await checkConditionAnswer();
  pins.dispose();
  await checkStopAndReselect();
  await checkFormulaRecovery();
  await checkImageRecovery();
  finish(0);
}).catch(error => { console.error(error); finish(1); });
