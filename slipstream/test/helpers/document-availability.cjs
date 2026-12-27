'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createTermCardStore } = require('../../src/main/term-card-store');
const { createReadingReferenceStore } = require('../../src/main/reading-reference-store');
const { createReadingPins } = require('../../src/main/reading-pins');
const { createTermLibrary } = require('../../src/main/term-library');

const work = process.argv[2];
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
let win;
function Hidden(options) {
  win = new BrowserWindow({ ...options, show: false,
    webPreferences: { ...options.webPreferences, backgroundThrottling: false } });
  win.show = win.showInactive = win.focus = () => {};
  return win;
}
const run = code => win.webContents.executeJavaScript(code);
const inView = id => run(`(() => {
  const element = document.getElementById('${id}');
  const { top, bottom, left, width } = element.getBoundingClientRect();
  return width && element.contains(document.elementFromPoint(left + width / 2, (top + bottom) / 2));
})()`);
const click = id => run(`document.getElementById('${id}').click()`);
async function until(condition, label) {
  const end = Date.now() + 5500;
  while (Date.now() < end) { if (await condition()) return; await pause(40); }
  throw new Error('Timed out waiting for ' + label);
}
const visible = id => run(`Boolean(document.getElementById('${id}')?.offsetWidth)`);
const text = id => run(`document.getElementById('${id}').textContent`);

async function libraryCheck() {
  const pending = new Set(), downloads = [];
  const store = createTermCardStore(path.join(work, 'cards'), async (files, fetch) =>
    files.map(file => {
      const name = path.basename(file);
      if (!pending.has(name)) return 'local';
      if (fetch) downloads.push(name);
      return fetch ? 'requested' : 'deferred';
    }));
  const seed = { source: 'The train departs at one.', meaning: '火车', kind: 'concept', term: 'train', label: '列车', context: '下午出发' };
  const local = (await store.save(seed)).card;
  const cloud = (await store.save({ ...seed, term: 'departs', meaning: '出发', label: '离开' })).card;
  const linked = await store.edit(local.id, { ...local, links: [cloud.id] }, local.revision);
  pending.add(cloud.fileName);
  const library = createTermLibrary({ BrowserWindow: Hidden, ipcMain, store, shell: {}, dialog: {} });
  library.open(local.id);
  await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  await until(async () => (await text('count')) === '本机 1', 'one readable card');
  assert.deepEqual(downloads, []);
  assert(await visible('download-cards'), 'provide a way to bring back the missing cards');
  assert.match(await text('availability'), /1 张/);
  await click('edit');
  await run(`(() => {
    const field = document.getElementById('notes');
    field.value = '尚未保存';
    field.dispatchEvent(new Event('input'));
  })()`);
  await click('save');
  await until(async () => (await text('message')).includes('下载'), 'explanation while a linked file is missing');
  assert(!await visible('discard'), 'missing content never requires discarding a draft');
  await click('download-cards');
  await until(() => downloads.length > 0, 'intentional request');
  assert.deepEqual(downloads, [cloud.fileName]);
  assert.equal(await text('count'), '本机 1');
  pending.clear();
  await until(async () => (await text('count')) === '2', 'completed download');
  assert.equal(await text('message'), '', 'remove the stale availability warning');
  assert(!await visible('download-cards'));
  assert.equal(await run('document.getElementById("notes").value'), '尚未保存');
  assert(await visible('save'));
  assert.equal(await text('edit-status'), '有未保存的修改');
  assert.deepEqual((await store.findMatching(seed)).links, linked.links);
  await click('save');
  await until(async () => (await text('edit-status')) === '已保存在本地', 'save after recovery');
  assert.equal((await store.findMatching(seed)).notes, '尚未保存');
  assert.deepEqual((await store.findMatching(seed)).links, [cloud.id]);
  await compareEdits(store, seed, cloud.id);
  pending.add(local.fileName);
  pending.add(cloud.fileName);
  await click('refresh');
  await until(async () => (await text('count')) === '本机 0', 'all pending');
  assert(await visible('download-cards'));
  assert(!await run('document.body.innerText.includes("还没有保存的卡片")'));
  assert.deepEqual(downloads, [cloud.fileName]);
  library.dispose();
}

async function compareEdits(store, seed, cloudId) {
  await click('edit');
  await run(`(() => {
    for (const [field, text] of [['notes','本机的笔记'], ['label','我记作列车']]) {
      const input = document.getElementById(field);
      input.value = text;
      input.dispatchEvent(new Event('input'));
    }
  })()`);
  const saved = await store.findMatching(seed);
  const newer = await store.edit(saved.id, { ...saved, notes: '另一处的笔记', context: '另一处的说明' }, saved.revision);
  await click('save');
  await until(async () => /别处修改/.test(await text('message')), 'a concurrent edit');
  assert(await visible('compare-card'), 'allow review without discarding the draft');
  const begin = async () => {
    await click('compare-card');
    await until(() => visible('card-review'), 'review latest changes');
    assert(await run('document.getElementById("apply-review").disabled'), 'no default winner');
    assert.match(await text('card-review'), /本机的笔记/);
  };
  await begin();
  assert.match(await text('card-review'), /另一处的说明/);
  await click('cancel-review');
  await until(async () => !await visible('card-review'), 'close without changing either version');
  assert.equal(await run('document.getElementById("notes").value'), '本机的笔记');
  assert.equal((await store.findMatching(seed)).revision, newer.revision);
  await begin();
  await click('notes-mine');
  await click('apply-review');
  await until(async () => !await visible('card-review'), 'return to the draft');
  assert.equal(await run('document.getElementById("notes").value'), '本机的笔记');
  assert.equal(await run('document.getElementById("context").value'), '另一处的说明');
  assert.equal(await run('document.getElementById("label").value'), '我记作列车');
  assert.equal((await store.findMatching(seed)).revision, newer.revision, 'no automatic write');
  const again = await store.edit(saved.id, { ...newer, notes: '第三次更新' }, newer.revision);
  await click('save');
  await until(() => visible('compare-card'), 'protect an even newer edit');
  await begin();
  assert.match(await text('card-review'), /第三次更新/);
  await click('notes-disk');
  await click('apply-review');
  await until(async () => !await visible('card-review'), 'accept the latest note');
  assert.equal((await store.findMatching(seed)).revision, again.revision);
  await click('save');
  await until(async () => (await text('edit-status')) === '已保存在本地', 'confirmed merge');
  const result = await store.findMatching(seed);
  assert.equal(result.notes, '第三次更新');
  assert.equal(result.context, '另一处的说明');
  assert.equal(result.label, '我记作列车');
  assert.deepEqual(result.links, [cloudId]);
}

async function lookupCheck() {
  const seed = { source: 'The train departs at one.', term: 'train', label: '火车',
    kind: 'concept', meaning: '本地释义', context: '站台上的车' };
  let offline = true, calls = 0, opened = 0;
  const store = createTermCardStore(path.join(work, 'lookup'), async files =>
    files.map(() => offline ? 'deferred' : 'local'));
  const saved = (await store.save(seed)).card;
  const manager = createReadingPins({
    BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    findTermCard: store.findMatching, saveTermCard: store.save, onOpenLibrary: () => { opened++; },
    processReadingText: async request => {
      if (request.kind === 'translate') return { translation: '火车一点发车。', terms: [] };
      calls++;
      return { lookup: { meaning: '这次的解释', note: '这里指火车。' } };
    },
  });
  assert(manager.openText(seed.source).pinned);
  await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  await until(() => run('!!document.querySelector(".source-toggle")?.offsetWidth'), 'show original');
  await run('document.querySelector(".source-toggle").click()');
  const select = () => run(`(() => {
    const node = document.querySelector('.source-paragraph').firstChild;
    getSelection().setBaseAndExtent(node, 4, node, 9);
    document.dispatchEvent(new Event('selectionchange'));
    document.getElementById('lookup-selection').click();
  })()`);
  await select();
  await until(async () => (await text('lookup-meaning')) === '这次的解释', 'fallback');
  assert.match(await text('lookup-notice'), /下载/);
  assert.equal(calls, 1);
  assert(await visible('pending-library'), 'show recovery before a failed save');
  win.setContentSize(280, 335);
  await until(() => run('innerWidth <= 285 && innerHeight <= 340'), 'narrow lookup');
  // Stop scrolling as soon as the button is visible. A longer error can
  // otherwise push both recovery actions out of the reader's viewport.
  await run(`(() => {
    const panel = document.getElementById('lookup-panel');
    const save = document.getElementById('save-term');
    panel.scrollTop += save.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom + 1;
  })()`);
  assert(await inView('save-term'), 'save can be clicked before the message changes');
  await click('save-term');
  await until(async () => (await text('save-term')) === '重试保存', 'hold the save until files arrive');
  assert(await visible('pending-library'));
  await until(() => inView('pending-library'), 'recovery button in view');
  assert(await inView('save-term'), 'retry stays visible alongside the recovery action');
  assert.equal(await text('lookup-meaning'), '这次的解释');
  await click('pending-library');
  await until(() => opened === 1, 'open library');
  offline = false;
  await click('save-term');
  await until(async () => (await text('save-term')) === '打开卡片', 'existing card survives');
  assert(!await visible('pending-library'));
  assert.match(await text('lookup-notice'), /已有卡片/);
  assert.equal((await store.list()).cards.length, 1);
  assert.equal((await store.findMatching(seed)).revision, saved.revision);
  await click('lookup-close');
  await until(async () => !await visible('lookup-panel'), 'close lookup');
  await select();
  await until(async () => (await text('lookup-meaning')) === seed.meaning, 'local before cache');
  assert.match(await text('lookup-title'), /已存卡片/);
  assert.equal(calls, 1);
  manager.dispose();
}

async function referencesCheck() {
  let offline = false, requests = 0;
  const store = createReadingReferenceStore(path.join(work, 'papers'), async (files, download) =>
    files.map(() => {
      if (download) requests++;
      return offline ? (download ? 'requested' : 'deferred') : 'local';
    }));
  const other = await store.create('另一本教材');
  const paper = await store.create('流量模型');
  offline = true;
  const manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen,
    getMainWindow: () => null, referenceStore: store,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    processReadingText: async () => ({ translation: '让我们计算每分钟的人数。', terms: [] }) });
  assert(manager.openText('Let us count the people per minute.').pinned);
  const origin = win;
  const sourceState = () => origin.webContents.executeJavaScript('window.readingPin.act("ready").then(r => r.state)');
  await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  await until(async () => (await sourceState()).phase === 'done', 'read without the reference file');
  await click('documents');
  assert(await visible('open-references'), 'the document menu must open while the reference file is offline');
  await click('open-references');
  await until(() => win !== origin, 'linked reference window');
  if (win.webContents.isLoading()) await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
  await until(() => visible('reference-content'), 'paper window');
  assert.equal(requests, 0);
  assert(!await visible('paper-create'), 'a pending file is not an empty library');
  assert(await visible('download-references'));
  const snapshot = () => run('window.readingPin.act("ready").then(r => r.state)');
  await click('download-references');
  await until(() => requests === 1, 'download just the reference file');
  assert.equal((await snapshot()).paperId, null);
  offline = false;
  await until(async () => (await snapshot()).paperId === paper.id, 'restore the actual active paper');
  assert.equal((await sourceState()).paperId, paper.id);
  assert.equal(await run('document.getElementById("paper-title").value'), paper.title);
  assert(!await visible('download-references'));
  await click('reference-new');
  await run(`(() => {
    document.getElementById('reference-symbol').value = 'q';
    document.getElementById('reference-meaning').value = '每分钟通过的人数';
  })()`);
  win.setContentSize(300, 410);
  await until(() => run('innerWidth <= 310 && innerHeight <= 415'), 'narrow paper');
  await run("document.getElementById('reference-editor-save').scrollIntoView({block:'nearest'})");
  assert(await inView('reference-editor-save'));
  offline = true;
  await click('reference-editor-save');
  await until(() => visible('download-references'), 'cloud status for an interrupted edit');
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  assert(await visible('reference-editor'));
  await until(() => inView('download-references'), 'recovery inside the editor');
  assert(await run("document.getElementById('reference-editor-save').disabled"),
    'the user should not be asked to retry before the file is ready');
  await click('download-references');
  await until(() => requests === 2, 'retrieve without submitting');
  offline = false;
  await until(async () => !await visible('download-references'), 'available again');
  assert(await visible('reference-editor'));
  assert.equal(await run('document.getElementById("reference-meaning").value'), '每分钟通过的人数');
  assert.equal((await store.read()).papers[0].entries.length, 0);
  assert(!await run("document.getElementById('reference-editor-save').disabled"));
  await click('reference-editor-save');
  await until(async () => (await store.read()).papers[0].entries.length === 1, 'intentional save');
  assert.equal((await store.read()).papers[0].entries[0].meaning, '每分钟通过的人数');
  await until(async () => !await visible('reference-editor'), 'saved draft closes');
  await run(`Array.from(document.querySelectorAll('#reference-entries button'))
    .find(button => button.textContent === '修改').click()`);
  const original = (await store.read()).papers[0].entries[0];
  await run("document.getElementById('reference-meaning').value = '未保存的本机修改';" +
    "document.getElementById('reference-meaning').dispatchEvent(new Event('input'))");
  await store.edit(paper.id, original.id, { ...original, meaning: '另一处的修改' }, original.revision);
  await click('reference-editor-save');
  await until(async () => /改动/.test(await text('reference-notice')), 'revision conflict');
  await click('reference-refresh');
  await until(async () => (await text('reference-entries')).includes('另一处的修改'), 'review newer version');
  assert.equal(await run("document.getElementById('reference-meaning').value"), '未保存的本机修改');
  assert.equal((await store.read()).papers[0].entries[0].meaning, '另一处的修改');
  assert.match(await text('reference-editor-save'), /另存/);
  assert.match(await text('reference-newer'), /另一处的修改/);
  assert.equal((await store.read()).papers[0].entries.length, 1, 'refresh does not submit the draft');
  await click('reference-editor-save');
  await until(async () => (await store.read()).papers[0].entries.length === 2, 'keep a separate definition');
  assert.deepEqual((await store.read()).papers[0].entries.map(e => e.meaning).sort(),
    ['另一处的修改', '未保存的本机修改'].sort());
  await run(`window.readingPin.act('paper-select', { paperId: ${JSON.stringify(other.id)} })`);
  assert.equal((await snapshot()).paperId, other.id);
  assert.equal((await sourceState()).paperId, other.id, 'the restored viewer still controls the originating card');
  manager.dispose();
}

app.whenReady().then(async () => {
  app.dock?.hide();
  await libraryCheck();
  await lookupCheck();
  await referencesCheck();
  console.log('Document recovery passed.');
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
