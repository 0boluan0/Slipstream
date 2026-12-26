'use strict';

// Run with Electron. Every processor and screenshot is a local, controlled fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, nativeImage, screen } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-reading-stream-'));
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await predicate()) return; await pause(20); }
  throw new Error(`Timed out: ${label}`);
}
function deferred(options) {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { options, promise, resolve, reject };
}
const act = (window, action, payload) => window.webContents.executeJavaScript(
  `window.readingPin.act(${JSON.stringify(action)}, ${JSON.stringify(payload) || 'undefined'})`);
const state = async window => (await act(window, 'ready')).state;
const dom = (window, code) => window.webContents.executeJavaScript(code);
const click = (window, id) => dom(window, `document.getElementById(${JSON.stringify(id)}).click()`);
const source = 'A conditional expectation is determined by the conditioning variable. '
  + 'The definition identifies the quantity used in this paragraph. '.repeat(8);
const fullTranslation = '条件期望由给定变量决定。' + '这一段说明所用对象的定义。'.repeat(24);
const firstTerm = 'conditional expectation', secondTerm = 'conditioning variable', thirdTerm = 'definition';
const answer = (quote, meaning) => ({ lookup: { quote, meaning, note: '这是完整的本地测试结果。', kind: 'concept', contextual: true } });
const translationResult = { translation: fullTranslation, terms: [], termsStatus: 'ready' };
let manager;
function cleanup() {
  manager?.dispose();
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  fs.rmSync(work, { recursive: true, force: true });
}

async function select(window, quote, selector = '.source-paragraph') {
  await dom(window, `(() => {
    const source = document.querySelector(${JSON.stringify(selector)});
    const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
    let node, start = -1;
    while ((node = walker.nextNode())) { start = node.textContent.indexOf(${JSON.stringify(quote)}); if (start >= 0) break; }
    if (!node || start < 0) throw new Error('Fixture quote not found');
    const range = document.createRange(); range.setStart(node, start); range.setEnd(node, start + ${quote.length});
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  })()`);
}
async function startLookup(window, quote) {
  await click(window, 'tab-parallel');
  await select(window, quote);
  assert.equal(await dom(window, 'document.getElementById("selection-bar").hidden'), false);
  await click(window, 'lookup-selection');
}
// A real source selection and real scroll containers must survive another chunk.
async function interactionSnapshot(window, setup = false) {
  if (setup) {
    await click(window, 'tab-parallel');
    await select(window, firstTerm);
    await dom(window, `(() => {
      document.getElementById('tab-parallel').focus({ preventScroll: true });
      document.getElementById('scroll-area').scrollTop = 31;
      document.getElementById('lookup-panel').scrollTop = 17;
      window.fixtureSourceNode = document.querySelector('.source-paragraph');
    })()`);
  }
  await pause(40);
  return dom(window, `(() => {
    const selection = window.getSelection(), range = selection.rangeCount ? selection.getRangeAt(0) : null;
    return { focus: document.activeElement.id, selected: selection.toString(), start: range?.startOffset,
      end: range?.endOffset, sourceSame: window.fixtureSourceNode === document.querySelector('.source-paragraph'),
      mainTop: document.getElementById('scroll-area').scrollTop,
      panelTop: document.getElementById('lookup-panel').scrollTop, x: window.scrollX, y: window.scrollY };
  })()`);
}

app.whenReady().then(async () => {
  app.dock?.hide();
  function OffscreenWindow(options) {
    const window = new BrowserWindow({ ...options, show: false });
    window.show = window.showInactive = window.focus = () => {};
    return window;
  }
  let settings = { setupMode: 'full', activeBackend: 'custom', activeModel: 'stream-fixture',
    customEndpointUrl: 'http://127.0.0.1:11434/v1' };
  const jobs = [], copies = [], saves = [];
  const processor = options => {
    const job = deferred(options); jobs.push(job); return job.promise;
  };
  async function jobAt(kind, index) {
    await until(() => jobs.filter(job => job.options.kind === kind).length > index, `${kind} fixture ${index}`);
    const job = jobs.filter(item => item.options.kind === kind)[index];
    assert.equal(typeof job.options.onPreview, 'function', `${kind} receives onPreview`);
    return job;
  }
  manager = createReadingPins({ BrowserWindow: OffscreenWindow, ipcMain, screen, getSettings: () => settings,
    getMainWindow: () => null, captureSupported: false, processReadingText: processor,
    findTermCard: async () => null, copyText: value => copies.push(value),
    saveTermCard: async input => { saves.push(input); return { card: { id: 'local-fixture' } }; } });
  assert(manager.openText(source).success);
  const reader = BrowserWindow.getAllWindows()[0], translate = await jobAt('translate', 0);
  const prefix = '正在显示第一句。' + '读者可以继续看已经出现的文字。'.repeat(20);
  translate.options.onPreview({ translation: prefix });
  await until(async () => (await state(reader)).segments[0]?.preview === prefix, 'translation preview');
  let current = await state(reader);
  assert.equal(current.translation, ''); assert.equal(current.segments[0].translation, '');
  assert.equal(current.segments[0].status, 'translating');
  assert.match(await dom(reader, 'document.getElementById("translation").textContent'), /正在显示第一句/u);
  assert.match(await dom(reader, 'document.getElementById("status").innerText'), /正在生成译文/u);
  const typeSize = () => dom(reader, 'getComputedStyle(document.querySelector(".translation-paragraph")).fontSize');
  const previewSize = await typeSize();
  assert.equal(await dom(reader, 'document.querySelector(".translation-paragraph").getAttribute("aria-busy")'), 'true');
  assert.equal(await act(reader, 'copy'), false); assert.equal(copies.length, 0);
  assert.equal(await dom(reader, 'document.getElementById("copy").disabled'), true);
  const translationPosition = await interactionSnapshot(reader, true);
  assert(translationPosition.mainTop > 0, 'fixture exercises an actual scrolled reading area');
  translate.options.onPreview({ translation: `${prefix} 新到的一句。` });
  await until(async () => (await state(reader)).segments[0]?.preview.endsWith('新到的一句。'), 'next translation chunk');
  assert.deepEqual(await interactionSnapshot(reader), translationPosition, 'translation chunks preserve focus, selection and scroll');
  await select(reader, '正在显示第一句。', '.translation-paragraph');
  const selectedTranslation = await interactionSnapshot(reader);
  assert.equal(selectedTranslation.selected, '正在显示第一句。');
  translate.options.onPreview({ translation: `${prefix} 新到的一句。 再到的一句。` });
  await until(async () => (await state(reader)).segments[0]?.preview.endsWith('再到的一句。'), 'append after selected preview');
  assert.deepEqual(await interactionSnapshot(reader), selectedTranslation, 'appending translation preserves a selection inside its earlier sentence');
  translate.resolve(translationResult);
  await until(async () => (await state(reader)).phase === 'done', 'complete translation');
  current = await state(reader);
  assert.equal(current.translation, fullTranslation); assert(!current.segments[0].preview);
  assert.equal(await typeSize(), previewSize, 'no font jump after the last chunk');
  assert.equal(await act(reader, 'copy'), true); assert.deepEqual(copies, [fullTranslation]);

  // Clarifications are temporary, scoped to one completed segment and independent of term storage.
  assert.equal(await dom(reader, "document.querySelector('.clarify-paragraph')?.textContent"), '讲解这段');
  await dom(reader, "document.querySelector('.clarify-paragraph').click()");
  const paragraph = await jobAt('clarify', 0);
  assert.equal(paragraph.options.text, source.trim());
  assert.equal(paragraph.options.focus, undefined);
  assert.equal(await dom(reader, "document.querySelector('#lookup-title').innerText"), 'AI 讲解');
  await click(reader, 'clarify-compare');
  assert.equal(await dom(reader, "document.querySelector('#clarify-source').innerText"), source.trim(),
    'the local excerpt can be compared before the provider returns');
  paragraph.options.onPreview({ lookup: { kind: 'clarification', quote: '', meaning: '先看条件。' } });
  await until(async () => (await dom(reader, "document.querySelector('#lookup-meaning').textContent")) === '先看条件。', 'paragraph preview');
  assert.equal(await dom(reader, "document.querySelector('#clarify-source').hidden"), false,
    'preview does not close the reader’s comparison');
  await select(reader, '给定变量', '.translation-paragraph');
  assert.equal(await dom(reader, "document.querySelector('#selection-bar').hidden"), false);
  await click(reader, 'lookup-selection');
  const phrase = await jobAt('clarify', 1);
  assert.equal(paragraph.options.signal.aborted, true);
  assert.deepEqual(phrase.options.focus, { translation: fullTranslation, start: 5, end: 9 });
  paragraph.resolve({ lookup: { kind: 'clarification', quote: '', meaning: '不应再出现。' } });
  phrase.resolve({ lookup: { kind: 'clarification', quote: '给定变量', meaning: '用它来确定可以利用的信息。', sourceQuote: source } });
  await until(async () => (await state(reader)).lookupStatus === 'done', 'Chinese phrase completed');
  assert.equal((await state(reader)).lookup.quote, '给定变量');
  assert.equal(await dom(reader, "document.querySelector('#save-term').closest('[hidden]') !== null"), true);
  assert.equal(await act(reader, 'save-term'), false);
  assert.equal(await act(reader, 'reference-draft'), false);
  assert.equal(saves.length, 0);
  assert.equal(await dom(reader, "document.querySelector('#clarify-source').hidden"), true);
  assert.equal(await dom(reader, "document.querySelector('#lookup-evidence').hidden"), true, 'no duplicate quote');
  await click(reader, 'clarify-compare');
  assert.equal(await dom(reader, "document.querySelector('#clarify-source').textContent"), source.trim());
  await dom(reader, `(() => {
    const input = document.getElementById('clarify-question');
    input.value = '是已知的吗？';
    input.form.requestSubmit();
  })()`);
  const followup = await jobAt('clarify', 2);
  assert.equal(followup.options.question, '是已知的吗？');
  assert.deepEqual(followup.options.focus, phrase.options.focus);
  assert.equal(await dom(reader, "document.getElementById('clarify-compare').getAttribute('aria-expanded')"), 'false',
    'a new question on the same selection starts at the answer without carrying the old expanded detail');
  followup.reject(new Error('reading-invalid-output'));
  await until(async () => (await state(reader)).lookupStatus === 'error', 'failed follow-up');
  assert.equal(await dom(reader, "document.getElementById('clarify-question').value"), '是已知的吗？',
    'a failed question can be edited without typing it again');
  await select(reader, '条件期望', '.translation-paragraph');
  await click(reader, 'lookup-retry');
  const retried = await jobAt('clarify', 3);
  assert.equal(retried.options.question, '是已知的吗？');
  assert.deepEqual(retried.options.focus, phrase.options.focus);
  await click(reader, 'lookup-close');
  await until(() => retried.options.signal.aborted, 'dismiss stops follow-up');
  retried.resolve({ lookup: { kind: 'clarification', quote: '给定变量', meaning: '收起后的回答。' } });
  assert.equal((await state(reader)).translation, fullTranslation);

  await startLookup(reader, firstTerm);
  const first = await jobAt('lookup', 0), firstPreview = '首个解释正在生成。'.repeat(60);
  first.options.onPreview({ lookup: { quote: firstTerm, meaning: firstPreview, note: '', kind: 'concept' } });
  await until(async () => (await state(reader)).lookupPreview?.meaning === firstPreview, 'lookup preview');
  assert.equal((await state(reader)).lookup.meaning, undefined);
  assert.match(await dom(reader, 'document.getElementById("lookup-meaning").textContent'), /首个解释正在生成/u);
  assert.equal(await dom(reader, 'document.getElementById("lookup-meaning").getAttribute("aria-busy")'), 'true');
  assert.equal(await dom(reader, 'document.getElementById("save-term").disabled'), true);
  assert.equal(await act(reader, 'save-term'), false); assert.equal(saves.length, 0);
  const lookupPosition = await interactionSnapshot(reader, true);
  assert(lookupPosition.panelTop > 0, 'fixture exercises an actual scrolled explanation');
  first.options.onPreview({ lookup: { quote: firstTerm, meaning: `${firstPreview} 后到的一句。`, note: '', kind: 'concept' } });
  await until(async () => (await state(reader)).lookupPreview?.meaning.endsWith('后到的一句。'), 'next lookup chunk');
  assert.deepEqual(await interactionSnapshot(reader), lookupPosition, 'lookup chunks preserve focus, selection and scroll');
  await select(reader, '首个解释正在生成。', '#lookup-meaning');
  const selectedMeaning = await interactionSnapshot(reader);
  assert.equal(selectedMeaning.selected, '首个解释正在生成。');
  first.options.onPreview({ lookup: { quote: firstTerm, meaning: `${firstPreview} 后到的一句。 再到的一句。`, note: '', kind: 'concept' } });
  await until(async () => (await state(reader)).lookupPreview?.meaning.endsWith('再到的一句。'), 'append after selected explanation');
  assert.deepEqual(await interactionSnapshot(reader), selectedMeaning, 'appending explanation preserves a selection inside its earlier sentence');

  await startLookup(reader, secondTerm);
  const second = await jobAt('lookup', 1);
  assert(first.options.signal.aborted, 'changing selection aborts the old request');
  first.options.onPreview({ lookup: { quote: firstTerm, meaning: '旧选区晚到内容。', note: '', kind: 'concept' } });
  first.resolve(answer(firstTerm, '旧选区晚到完整结果。'));
  await pause(40);
  current = await state(reader);
  assert.equal(current.lookup.quote, secondTerm); assert(!current.lookupPreview);
  second.options.onPreview({ lookup: { quote: secondTerm, meaning: '第二个解释首句。', note: '', kind: 'concept' } });
  await until(async () => (await state(reader)).lookupPreview?.meaning === '第二个解释首句。', 'new selection preview');
  second.resolve(answer(secondTerm, '第二个解释完整结果。'));
  await until(async () => (await state(reader)).lookupStatus === 'done', 'new selection complete');
  assert(!(await state(reader)).lookupPreview);
  assert.equal(await act(reader, 'save-term'), true);
  assert.equal(saves.length, 1); assert.equal(saves[0].meaning, '第二个解释完整结果。');

  await startLookup(reader, firstTerm);
  const interrupted = await jobAt('lookup', 2); // A cancelled preview was never cached.
  interrupted.options.onPreview({ lookup: { quote: firstTerm, meaning: '会中断的半成品。', note: '', kind: 'concept' } });
  interrupted.reject(new Error('fixture interruption'));
  await until(async () => (await state(reader)).lookupStatus === 'error', 'interrupted stream');
  assert(!(await state(reader)).lookupPreview); assert(!(await state(reader)).lookup.meaning);
  assert.equal(await act(reader, 'save-term'), false); assert.equal(saves.length, 1);
  await click(reader, 'lookup-retry');
  const dismissed = await jobAt('lookup', 3); // Failed previews were not cached either.
  dismissed.options.onPreview({ lookup: { quote: firstTerm, meaning: '即将收起的解释。', note: '', kind: 'concept' } });
  await until(async () => Boolean((await state(reader)).lookupPreview), 'dismissible preview');
  await click(reader, 'lookup-close');
  await until(async () => !(await state(reader)).lookup, 'dismiss explanation');
  assert(dismissed.options.signal.aborted);
  const dismissedState = await state(reader);
  dismissed.options.onPreview({ lookup: { quote: firstTerm, meaning: '收起后晚到内容。', note: '', kind: 'concept' } });
  dismissed.resolve(answer(firstTerm, '收起后晚到结果。')); await pause(40);
  assert.deepEqual(await state(reader), dismissedState, 'dismissed stream cannot republish');
  assert.equal(await dom(reader, 'document.getElementById("lookup-panel").hidden'), true);
  const beforeCached = jobs.length;
  await startLookup(reader, secondTerm);
  await until(async () => (await state(reader)).lookupStatus === 'done', 'completed answer cache');
  assert.equal(jobs.length, beforeCached); assert.equal((await state(reader)).lookup.meaning, '第二个解释完整结果。');
  await startLookup(reader, thirdTerm);
  const closedLookup = await jobAt('lookup', 4);
  closedLookup.options.onPreview({ lookup: { quote: thirdTerm, meaning: '关闭前首句。', note: '', kind: 'concept' } });
  reader.close();
  await until(() => closedLookup.options.signal.aborted && reader.isDestroyed(), 'native close cancels lookup');
  closedLookup.options.onPreview({ lookup: { quote: thirdTerm, meaning: '关闭后晚到。', note: '', kind: 'concept' } });
  closedLookup.resolve(answer(thirdTerm, '关闭后结果。')); await pause(40);
  assert.equal(BrowserWindow.getAllWindows().length, 0);

  assert(manager.openText(source).success);
  const cancelledReader = BrowserWindow.getAllWindows()[0], cancelledText = await jobAt('translate', 1);
  cancelledText.options.onPreview({ translation: '配置改变前的半成品。' });
  await until(async () => Boolean((await state(cancelledReader)).segments[0]?.preview), 'cancellable text preview');
  manager.invalidateProcessing(); settings = { ...settings, activeModel: 'new-fixture' };
  assert(cancelledText.options.signal.aborted);
  cancelledText.options.onPreview({ translation: '取消后的晚到内容。' });
  cancelledText.resolve(translationResult); await pause(40);
  assert.equal((await state(cancelledReader)).translation, '');
  assert.equal(await act(cancelledReader, 'copy'), false); assert.equal(copies.length, 1);
  assert.doesNotMatch(await dom(cancelledReader, 'document.getElementById("translation").textContent'), /取消后的晚到内容/u);
  manager.dispose();

  settings = { ...settings, screenshotReadingMode: 'image' };
  const images = [];
  manager = createReadingPins({ BrowserWindow: OffscreenWindow, ipcMain, screen, getSettings: () => settings,
    getMainWindow: () => null, requestCapturePermission: async () => ({ granted: true }),
    captureRegion: async () => {
      const file = path.join(work, 'fixture.png');
      fs.writeFileSync(file, nativeImage.createFromBitmap(Buffer.alloc(120 * 80 * 4, 255), { width: 120, height: 80 }).toPNG());
      return file;
    }, readScreenshot: options => { const job = deferred(options); images.push(job); return job.promise; },
    processReadingText: async options => {
      assert.equal(options.kind, 'clarify');
      assert.equal(options.text, source);
      return { lookup: { kind: 'clarification', quote: '', meaning: '先核对这段的条件。' } };
    },
    copyText: value => copies.push(value) });
  const capture = manager.capture();
  await until(() => images.length === 1, 'screenshot reader');
  const imageCard = BrowserWindow.getAllWindows()[0], imageJob = images[0];
  assert.equal(imageJob.options.withReferences, false, 'temporary screenshots do not collect paper definitions');
  assert.equal(typeof imageJob.options.onPreview, 'function');
  imageJob.options.onPreview({ text: source, translation: '截图首句已经出现。', uncertain: [] });
  await until(async () => (await state(imageCard)).segments[0]?.preview === '截图首句已经出现。', 'screenshot preview');
  assert.equal((await state(imageCard)).translation, '');
  assert.match(await dom(imageCard, 'document.getElementById("translation").textContent'), /截图首句已经出现/u);
  assert.equal(await act(imageCard, 'copy'), false);
  imageJob.reject(new Error('fixture image interruption')); await capture;
  assert.equal((await state(imageCard)).phase, 'error'); assert.equal((await state(imageCard)).translation, '');
  assert(!(await state(imageCard)).segments.some(segment => segment.preview));
  assert.equal(await act(imageCard, 'copy'), false);
  await click(imageCard, 'retry');
  await until(() => images.length === 2, 'screenshot retry');
  const retryImage = images[1];
  retryImage.options.onPreview({ text: source, translation: '不确定图片的未核验内容。', uncertain: ['右侧一处未读清'] });
  await pause(40);
  assert.equal((await state(imageCard)).translation, '');
  assert(!(await state(imageCard)).segments.some(segment => segment.preview), 'uncertain image does not publish an unvalidated preview');
  const completedImage = { text: source, ...translationResult, uncertain: ['右侧一处未读清'] };
  retryImage.options.onTranslation(completedImage);
  await until(async () => (await state(imageCard)).phase === 'done', 'validated image translation before optional review');
  assert.match((await state(imageCard)).notice, /右侧一处未读清/u);
  assert.equal(await act(imageCard, 'copy'), true); assert.deepEqual(copies, [fullTranslation, fullTranslation]);
  const lengthy = '这里的一个数学符号可能有误。'.repeat(18);
  retryImage.resolve({ ...completedImage, uncertain: [lengthy, '另有上下标需要核对。'] });
  await until(async () => (await state(imageCard)).formulaStatus === 'uncertain', 'pending visual check');
  assert((await state(imageCard)).notice.length <= 65, 'technical details must not cover the translation');
  assert.equal(await dom(imageCard, 'document.getElementById("notice-detail").open'), false);
  assert.match(await dom(imageCard, 'document.getElementById("status").textContent'), /核对/u);
  await dom(imageCard, 'document.querySelector("#notice-detail summary").click()');
  assert((await dom(imageCard, 'document.getElementById("notice-issues").innerText')).includes(lengthy));
  await dom(imageCard, "document.querySelector('.clarify-paragraph').click()");
  await until(async () => (await state(imageCard)).lookupStatus === 'done', 'image clarification on recognized text');
  assert.match(await dom(imageCard, "document.querySelector('#lookup-title').innerText"), /依据识别文字/u);
  await click(imageCard, 'lookup-close');
  await click(imageCard, 'notice-image');
  assert.equal(await dom(imageCard, 'document.getElementById("original").hidden'), false);
  assert.equal(images.length, 2, 'comparing original pixels does not send them again');
  imageCard.close();
  await until(() => imageCard.isDestroyed(), 'close completed image');
  const closeCapture = manager.capture();
  await until(() => images.length === 3, 'closable screenshot');
  const closingImage = BrowserWindow.getAllWindows()[0], lateImage = images[2];
  lateImage.options.onPreview({ text: source, translation: '关闭前图片首句。', uncertain: [] });
  closingImage.close();
  await until(() => lateImage.options.signal.aborted && closingImage.isDestroyed(), 'native close cancels image');
  lateImage.options.onPreview({ text: source, translation: '关闭后图片晚到内容。', uncertain: [] });
  lateImage.resolve({ text: source, ...translationResult, uncertain: [] }); await closeCapture;
  assert.equal(BrowserWindow.getAllWindows().length, 0);
  assert.equal(saves.length, 1, 'only one completed lookup reached storage');
  console.log('Reading stream native checks passed: text/image previews, real selection buttons, stable focus/scroll/selection, completed-only copy/save/cache, replacement/dismissal/close/configuration cancellation, interruption and image uncertainty. Fixed fixtures only; no API calls or visible windows.');
  cleanup(); app.exit(0);
}).catch(error => { console.error(error); cleanup(); app.exit(1); });
setTimeout(() => { console.error('Reading stream check exceeded 60 seconds.'); cleanup(); app.exit(1); }, 60000).unref();
