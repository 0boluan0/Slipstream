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

async function checkHandwritingDetail(compareDraft) {
  const details = () => run(`(() => {
    const photo = document.getElementById('correction-image');
    const frame = document.getElementById('correction-image-frame');
    const box = photo.getBoundingClientRect();
    const preview = document.getElementById('expression-preview');
    return { width: box.width, center: box.left + box.width / 2, y: box.top + box.height / 2,
      top: preview.getBoundingClientRect().top, text: document.getElementById('source-editor').value,
      scrolling: frame.scrollWidth - frame.clientWidth };
  })()`);
  const start = await details();
  assert(start.width > 0);
  const press = (type, dx) => card.webContents.sendInputEvent({
    type, x: Math.round(start.center + dx), y: Math.round(start.y), button: 'left', clickCount: 1,
    modifiers: type === 'mouseUp' ? [] : ['leftButtonDown'],
  });
  press('mouseDown', 0);
  await until(async () => (await details()).width >= start.width * 2, 'magnify under the pointer');
  assert(await compareDraft());
  const zoomed = await details();
  assert.equal(zoomed.top, start.top);
  assert(Math.abs(zoomed.center - start.center) < 2);
  press('mouseMove', 24);
  await until(async () => (await details()).center < start.center - 10, 'follow the pointer');
  press('mouseUp', 24);
  await until(async () => (await details()).width === start.width, 'release to restore');
  assert.deepEqual(await details(), start);

  const key = (key, type = 'keydown') => run(`(() => {
    const frame = document.getElementById('correction-image-frame');
    frame.focus();
    return frame.dispatchEvent(new KeyboardEvent('${type}', { key: '${key}', bubbles: true, cancelable: true }));
  })()`);
  for (const end of ['keyup', 'Escape', 'blur']) {
    assert.equal(await key(' '), false);
    assert(await compareDraft());
    assert.equal(await key('ArrowLeft'), false);
    assert((await details()).center > start.center + 5);
    // A hidden fixture cannot take system focus. Deliver the browser's loss-of-focus event directly.
    if (end === 'blur') await run("window.dispatchEvent(new FocusEvent('blur'))");
    else if (end === 'Escape') assert.equal(await key('Escape'), false);
    else await key(' ', 'keyup');
    assert.deepEqual(await details(), start, end);
  }
}

app.whenReady().then(async () => {
  app.dock?.hide();
  const image = nativeImage.createFromPath(path.resolve(__dirname, '../../src/shared/reading-setup.png'));
  const { width, height } = image.getSize();
  const boxes = [{ x: 1248, y: 78, w: 182, h: 52 }, { x: 1469, y: 201, w: 181, h: 47 }];
  const input = { image: image.toDataURL(), destination: { backend: 'on_device', model: 'test', endpoint: '' } };
  const result = { text: 'The equation holds.', translation: '等式成立。', uncertain: ['请核对。'], terms: [] };
  const calls = [], copies = [];
  let draft = String.raw`\[q=\sqrt{z}\]`;
  let second = '$$q=' + '3t+'.repeat(15) + 'r$$';
  let hasInk = false;
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'test', screenshotReadingMode: 'image' }),
    copyText: value => copies.push(value),
    handwritingAvailable: () => hasInk,
    nativeImage,
    readHandwriting: async ({ onlyIfIdle }) => ({ source: onlyIfIdle ? second : draft }),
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
  await until(() => !card.webContents.isLoadingMainFrame() && run(`(() => {
    const image = document.getElementById('waiting-image');
    return image?.naturalWidth && image.offsetWidth && getComputedStyle(image).filter === 'none'
      && image.src === document.getElementById('source-image').src && document.getElementById('stop-crop').offsetWidth;
  })()`), 'original pixels and recrop while waiting');
  await click('waiting-preview');
  assert.equal(await run("document.getElementById('tab-image').getAttribute('aria-selected')"), 'true');
  await click('tab-translation');
  assert.equal(calls.length, 1, 'preview never repeats recognition');
  calls[0].onFormulaAreas({ width, height, boxes });
  await until(() => !card.webContents.isLoadingMainFrame() && pixels(0), 'the first formula during recognition');
  assert.equal(await run("document.getElementById('waiting-image').offsetWidth"), 0, 'one view of the image');
  assert(await run("document.getElementById('stop-crop').offsetWidth"));
  assert.equal(await run("document.getElementById('copy').disabled"), true);
  calls[0].onTranslationStart();
  const translating = () => run("document.getElementById('reading-stage').offsetWidth && document.getElementById('reading-stage').innerText.includes('翻译')");
  await until(translating, 'translation progress');
  request.resolve(result);
  await until(() => run("document.getElementById('formula-reveal').offsetWidth && !document.getElementById('formula-pixels').offsetWidth"), 'auto collapse');
  assert(await run("document.getElementById('loading').hidden && !document.getElementById('waiting-image').hasAttribute('src')"));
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
  const panKey = key => run(`document.getElementById('formula-frame').dispatchEvent(
    new KeyboardEvent('keydown', {key:${JSON.stringify(key)},bubbles:true,cancelable:true}))`);
  const horizontal = () => run(`(() => {
    const frame = document.getElementById('formula-frame');
    const box = frame.getBoundingClientRect();
    return { x: Math.floor(box.left), y: Math.floor(box.top + box.height / 2),
      width: frame.clientWidth, left: frame.scrollLeft, end: frame.scrollWidth - frame.clientWidth };
  })()`);
  await panKey('Home');
  await until(async () => (await horizontal()).left === 0, 'jump to the first term');
  const scroll = await horizontal();
  const pointer = (type, x) => card.webContents.sendInputEvent({ type, x, y: scroll.y,
    button: 'left', clickCount: 1, modifiers: type === 'mouseUp' ? [] : ['leftButtonDown'] });
  pointer('mouseDown', scroll.x + scroll.width - 18);
  pointer('mouseMove', scroll.x + 35);
  pointer('mouseUp', scroll.x + 18);
  await until(async () => (await horizontal()).left > 0, 'drag the actual picture');
  assert(await pixels(1), 'pan never redraws a different formula');
  await panKey('End');
  await until(async () => Math.abs((await horizontal()).left - scroll.end) < 1, 'jump to the last term');
  await panKey('Enter');
  await until(async () => (await horizontal()).end === 0, 'fit the picture with the keyboard');
  await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await until(() => card.getBounds().height === initial, 'return to translation');
  assert.equal(await run("document.querySelector('.translation-paragraph').textContent"), result.translation);
  const cropActions = () => run(`[...document.querySelectorAll('[data-crop-open]')]
    .filter(button => button.offsetWidth).map(button => button.id)`);
  assert.deepEqual(await cropActions(), ['notice-crop']);
  await click('notice-image');
  assert.deepEqual(await cropActions(), ['original-crop'], 'one way to reselect on the original');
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
  await click('tab-translation');
  await until(() => run("document.getElementById('formula-viewer').hidden"), 'changing tabs returns to the full content');
  await click('formula-reveal');
  await until(() => pixels(0), 'reopen the same area in the translation');
  await click('formula-hide');
  assert.equal(await run("document.getElementById('formula-pixels').width"), 0, 'release hidden pixels');
  assert.equal(calls.length, 1);
  manager.clear();
  assert.equal(manager.openImage(input).success, true);
  calls[1].onFormulaAreas({ width, height, boxes });
  await until(() => !card.webContents.isLoadingMainFrame() && pixels(0), 'new card');
  await click('formula-next');
  await until(() => pixels(1), 'next formula during recognition');
  await click('formula-hide');
  const canResume = () => run(`(() => {
    const shown = id => !!document.getElementById(id).offsetWidth;
    return shown('formula-reveal') && !shown('formula-viewer')
      && !shown('notice-retake') && !shown('notice-image')
      && !shown('notice-crop') && shown('stop-crop')
      && document.activeElement.id === 'formula-reveal';
  })()`);
  assert(await canResume(), 'reopen from the current tab during recognition without a new read');
  calls[1].onTranslationStart();
  await until(translating, 'translation after collapse');
  assert(await canResume(), 'progress updates preserve the focused button');
  await click('formula-reveal');
  await until(() => pixels(1), 'reopen exactly where the reader stopped');
  assert.equal(calls.length, 2);
  request.resolve(result);
  await until(() => run("!!document.querySelector('.translation-paragraph')"), 'answer');
  assert(await pixels(1), 'a reader inspecting a different formula keeps it open');
  const number = { text: '(12)', x: 1750, y: 201, w: 40, h: 35 };
  const annotated = [boxes[0], { ...boxes[1], number }];
  for (const supplied of [true, false]) {
    manager.clear();
    assert.equal(manager.openImage(input).success, true);
    const reading = calls.at(-1);
    const literal = supplied ? '$$y_t=-x_t \\tag{12}$$' : '$\\displaystyle y_t=-x_t$';
    const translation = '测量值如下。\n' + literal;
    reading.onFormulaAreas({ width, height, boxes: annotated,
      annotation: supplied ? undefined : { text: number.text, literal } });
    request.resolve({ ...result, text: 'The measurement is\n' + literal, translation });
    const tag = "document.querySelector('.translation-paragraph .math-tag')";
    await until(() => run(`${tag}?.getAttribute('role') === 'button'`), 'clickable printed equation number');
    assert.equal(await run(`${tag}.textContent`), number.text);
    assert.match(await run("document.getElementById('status').textContent"), /编号/u);
    assert.equal(await run("document.querySelector('.translation-paragraph').dataset.mathSource"), translation);
    assert.equal(await run("window.readingPin.act('ready').then(r=>r.state.translation)"), translation);
    await click('copy');
    await until(() => copies.length === (supplied ? 1 : 2), 'copy numbered display as TeX');
    assert.equal(copies.at(-1), supplied ? translation : '测量值如下。\n$$\\displaystyle y_t=-x_t \\tag{12}$$');
    assert.equal(await run("window.readingPin.act('ready').then(r=>r.state.translation)"), translation);
    const count = calls.length;
    await run(supplied ? `${tag}.click()`
      : `${tag}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await until(() => pixels(1), 'number selects the matching formula instead of the largest area');
    assert.equal(await run(`(() => {
      const image = document.getElementById('source-image');
      const bitmap = document.getElementById('formula-label-pixels');
      if (!bitmap?.offsetWidth) return false;
      const { x, y, w, h } = ${JSON.stringify(number)};
      const expected = document.createElement('canvas');
      expected.width = w; expected.height = h;
      const ctx = expected.getContext('2d');
      ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
      const pixels = bitmap.getContext('2d').getImageData((bitmap.width-w)/2,(bitmap.height-h)/2,w,h).data;
      return ctx.getImageData(0,0,w,h).data.every((v,i) => v === pixels[i]);
    })()`), true, 'the displayed number comes from the same original pixels');
    await click('formula-prev');
    await until(() => pixels(0), 'move to a different formula');
    assert.equal(await run("document.getElementById('formula-label-pixels').width"), 0);
    await run("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    await until(() => run(`document.activeElement === ${tag}`), 'focus returns to the printed number');
    assert.equal(calls.length, count);
    if (!supplied) {
      await click('tab-image');
      await click('edit-source');
      await until(() => run("document.getElementById('source-editor').offsetWidth > 0"), 'editor');
      const corrected = 'The corrected measurement is\n' + literal;
      await run(`(() => {
        const editor = document.getElementById('source-editor');
        editor.value = ${JSON.stringify(corrected)};
        editor.dispatchEvent(new Event('input', { bubbles:true }));
      })()`);
      await click('confirm');
      await until(() => calls.length === count + 1, 'new translation');
      assert.equal(calls.at(-1).transcribedText, corrected);
      request.resolve({ ...result, text: corrected, translation });
      await until(() => run("window.readingPin.act('ready').then(r => r.state.phase === 'done')"), 'corrected');
      assert.equal(await run(`${tag} === null`), true, 'manual correction supersedes an inferred number');
      await click('copy');
      await until(() => copies.length === 3, 'copy corrected reading');
      assert.equal(copies.at(-1), translation);
    }
  }
  manager.clear();
  assert.equal(manager.openImage(input).success, true);
  const pending = request, final = calls.at(-1);
  manager.clear();
  assert.equal(final.signal.aborted, true);
  final.onFormulaAreas({ width, height, boxes });
  pending.resolve(result);
  assert.equal(calls.length, 6);
  assert.equal(manager.openImage(input).success, true);
  calls.at(-1).onFormulaAreas({ width, height, boxes: [boxes[0]] });
  const text = '$$r(x)=2x-1$$';
  request.resolve({ ...result, text, translation: text, uncertain: ['请核对符号。'] });
  const paired = () => run(`(() => {
    const visible = s => !!document.querySelector(s)?.offsetWidth;
    return visible('#formula-pixels') && visible('.correct-expression') && !visible('.source-toggle')
      && visible('.translation-paragraph .katex');
  })()`);
  await until(() => !card.webContents.isLoadingMainFrame() && paired(), 'compare original and expression directly');
  const edit = async () => {
    await run("document.querySelector('.correct-expression').click()");
    await until(() => run("document.activeElement.id === 'source-editor' && document.getElementById('correction-image-frame').offsetWidth"),
      'focus editable expression next to the original');
    assert.equal(await run("document.getElementById('source-editor').value"), text);
  };
  await edit();
  await click('expression-typeset');
  await run(`(() => {
    const editor = document.getElementById('source-editor');
    editor.value = '$$r(x)=3x-1$$';
    editor.dispatchEvent(new Event('input', { bubbles:true }));
  })()`);
  assert(await run("document.querySelector('#expression-preview .katex').offsetWidth && document.getElementById('expression-preview').textContent.includes('3')"));
  await click('expression-paper');
  await click('review-cancel');
  await until(paired, 'cancel restores view');
  await edit();
  assert.equal(calls.length, 7, 'comparison, edit and cancel stay local');
  await click('confirm');
  await until(() => calls.length === 8, 'confirm the literal expression');
  assert.equal(calls.at(-1).transcribedText, text);
  assert.equal(calls.at(-1).transcribedSingleFormula, true);
  request.resolve({ ...result, text, translation: text });
  await until(paired, 'return to the expression');
  manager.clear();
  hasInk = true;
  const small = image.resize({ width: 840, quality: 'best' });
  assert.equal(manager.openImage({ ...input, image: small.toDataURL(), handwriting: 'formula' }).success, true);
  const compareDraft = () => run(`(() => {
    const visible = selector => !!document.querySelector(selector)?.offsetWidth;
    return visible('#ink-edit') && visible('#correction-image-frame') && visible('#expression-preview .katex')
      && visible('#ink-crop') && !visible('#source-editor') && visible('#confirm');
  })()`);
  await until(() => !card.webContents.isLoadingMainFrame() && compareDraft(), 'handwritten formula and draft');
  await click('correction-zoom');
  assert.equal(await run("document.getElementById('confirm').offsetWidth"), 0);
  assert(await run(`(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const image = document.getElementById('correction-image');
    return image.clientWidth <= document.getElementById('correction-image-frame').clientWidth;
  })()`), 'the next press must target fitted pixels before the next paint');
  await until(compareDraft, 'return from zoom to draft');
  await until(() => run("document.getElementById('ink-second').offsetWidth"), 'alternate reading');
  await checkHandwritingDetail(compareDraft);
  await click('ink-second');
  assert.equal(await run("document.getElementById('source-editor').value"), second);
  await until(() => run("document.getElementById('ink-more').offsetWidth"), 'wide handwritten draft');
  await click('ink-more');
  assert(await run("document.querySelector('#expression-preview .math-block').scrollLeft > 0"));
  await click('ink-first');
  await run("document.querySelector('#expression-preview [data-symbol=\"2\"]').click()");
  assert.equal(await run("document.activeElement.id"), 'ink-input');
  assert.equal(await run("document.getElementById('ink-input').value"), 'z');
  await run("document.getElementById('ink-input').value = 'A'");
  await click('ink-keep');
  assert.equal(await run("document.getElementById('source-editor').value"), draft.replace('z', 'A'));
  await click('ink-undo');
  assert.equal(await run("document.getElementById('source-editor').value"), draft);
  await click('ink-edit');
  const corrected = String.raw`$$q=\frac{v}{z}$$`;
  const revise = () => run(`(() => {
    const editor = document.getElementById('source-editor');
    editor.value = ${JSON.stringify(corrected)};
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    return document.activeElement === editor;
  })()`);
  assert(await revise());
  await click('review-cancel');
  await until(compareDraft, 'return from editing to draft');
  assert.equal(await run("document.getElementById('source-editor').value"), draft);
  assert.equal(calls.length, 8, 'no translation before explicit confirmation');
  await click('ink-edit');
  assert(await revise());
  await click('confirm');
  await until(() => calls.length === 9, 'read corrected formula');
  assert.equal(calls.at(-1).transcribedText, corrected);
  request.resolve({ ...result, text: corrected, translation: corrected, uncertain: [] });
  await until(() => run(`document.querySelector('#translation[data-ink-formula] .translation-paragraph .katex')?.offsetWidth
    && document.querySelector('#ink-original img')?.naturalWidth
    && document.querySelector('.correct-expression')?.offsetWidth
    && document.querySelector('.ask-paragraph')?.offsetWidth`), 'ask about confirmed formula');
  assert.deepEqual(await run(`(() => {
    const parts = [...document.querySelectorAll('.formula-parts button')];
    const lit = () => document.querySelector('.translation-paragraph [data-part-lit]')?.textContent;
    const lower = parts.find(b => b.textContent.includes('分母'));
    lower.click();
    const bottom = lit();
    lower.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    const top = lit();
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return [bottom, top, !!lit()];
  })()`), ['z', 'v', false]);
  assert.equal(calls.length, 9, 'identifying parts must not start another reading');
  await click('copy');
  await until(() => copies.length === 4, 'copy confirmed formula');
  assert.equal(copies.at(-1), corrected);
  manager.clear();
  draft = String.raw`$$\frac{d\rho}{dx}$$`;
  second = String.raw`$$\frac{d\rho}{du}$$`;
  const openDraft = async () => {
    assert(manager.openImage({ ...input, image: small.toDataURL(), handwriting: 'formula' }).success);
    await until(() => !card.webContents.isLoadingMainFrame() && compareDraft(), 'return to ink');
    await until(() => run("document.getElementById('ink-second').offsetWidth"), 'second ink reading');
    await click('ink-second');
  };
  const confirm = async (source, count) => {
    assert.equal(await run("document.getElementById('source-editor').value"), source);
    assert.equal(calls.length, count - 1);
    await click('confirm');
    await until(() => calls.length === count, 'confirmed ink');
    assert.equal(calls.at(-1).transcribedText, source);
    request.resolve({ ...result, text: source, translation: source, uncertain: [] });
    await until(() => run("document.querySelector('.ask-paragraph')?.offsetWidth"), 'question after confirmation');
  };
  await openDraft();
  await run(`document.querySelector('#expression-preview [data-symbol="1"]').click()`);
  await run(`[...document.querySelectorAll('#ink-suggestions button')].find(b => b.textContent === 'P').click()`);
  assert.equal(await run("document.getElementById('source-editor').value"), second);
  await click('ink-keep');
  await confirm(String.raw`$$\frac{dP}{du}$$`, 10);
  await run("document.querySelector('.ask-paragraph').click()");
  await until(() => run("document.getElementById('clarify-question').offsetWidth"), 'question field');
  await run(`document.getElementById('clarify-question').value = '写出分母，指出求导变量。';
    document.getElementById('clarify-form').requestSubmit()`);
  await until(() => run("document.getElementById('lookup-title').textContent.includes('本机核对')"), 'answer from the corrected expression');
  const exchange = await run("window.readingPin.act('ready').then(r => r.state.lookup)");
  assert(exchange.reply.enabled);
  assert(exchange.meaning.includes('$P$ 对 $u$') && exchange.meaning.includes('分母是 $du$'));
  manager.clear();
  draft = String.raw`$$\begin{pmatrix}2.1\\4.5\end{pmatrix}$$`;
  second = draft.replace('2.1', '2.3');
  await openDraft();
  assert(await run("document.getElementById('ink-split').offsetWidth"));
  await click('ink-split');
  await click('ink-undo');
  assert.equal(await run("document.getElementById('source-editor').value"), second);
  await click('ink-split');
  await confirm(String.raw`$$\begin{pmatrix}2 & 3\\4 & 5\end{pmatrix}$$`, 11);
  const position = await run(`(() => {
    const button = document.querySelector('.matrix-position button');
    const press = key => button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const read = () => [button.textContent, document.querySelector('[data-current]')?.textContent];
    document.querySelector('[data-cell="2"]').click();
    const left = read();
    press('ArrowRight');
    const right = read();
    press('Escape');
    return [left, right, !!document.querySelector('[data-current], [data-cross]')];
  })()`);
  assert.deepEqual(position, [['第 2 行 第 1 列　4', '4'], ['第 2 行 第 2 列　5', '5'], false]);
  assert.equal(calls.length, 11);
  manager.clear();
  draft = second = String.raw`$$\int_{0}^{b}t\,dt$$`;
  assert(manager.openImage({ ...input, image: small.toDataURL(), handwriting: 'formula' }).success);
  await until(() => !card.webContents.isLoadingMainFrame() && compareDraft(), 'inspect the integral');
  await click('ink-point');
  assert.equal(await run("document.getElementById('ink-input').value"), '∫');
  await click('ink-choose');
  await until(() => run("document.getElementById('ink-palette').open"), 'pick an operator');
  assert.equal(await run("document.querySelector('#palette-groups [aria-pressed=true]').textContent"), '运算符');
  // KaTeX may render a single character as multiple glyphs. Each choice
  // must still map back to a single, editable source position.
  const checked = await run(`(() => {
    const api = window.inkSymbols;
    const initial = api.editable(document.getElementById('source-editor').value);
    const seen = new Set();
    const failures = [];
    for (const group of document.querySelectorAll('#palette-groups button')) {
      group.click();
      for (const button of document.querySelectorAll('#palette-choices button')) {
        const key = button.textContent;
        const next = api.change(initial, 0, key);
        const host = document.createElement('div');
        window.renderReadingMath(host, next, { imageMath: true });
        if (seen.has(key) || !window.traceReadingSymbols(host, api.editable(next))
          || host.querySelectorAll('[data-symbol="0"]').length !== 1) failures.push(key);
        seen.add(key);
      }
    }
    return { count: seen.size, failures };
  })()`);
  assert.deepEqual(checked, { count: 70, failures: [] });
  await run("[...document.querySelectorAll('#palette-choices button')].find(b => b.textContent === '∮').click()");
  const changed = String.raw`$$\oint_{0}^{b}t\,dt$$`;
  assert.equal(await run("document.getElementById('expression-preview').dataset.mathSource"), changed);
  assert.equal(await run("document.getElementById('source-editor').value"), draft);
  await click('ink-keep');
  assert.equal(await run("document.getElementById('source-editor').value"), changed);
  await click('ink-undo');
  assert.equal(await run("document.getElementById('source-editor').value"), draft);
  assert.equal(calls.length, 11);
  manager.clear();
  draft = second = String.raw`$$\frac{pq}{\bar{s}}$$`;
  assert(manager.openImage({ ...input, image: small.toDataURL(), handwriting: 'formula' }).success);
  await until(() => !card.webContents.isLoadingMainFrame() && compareDraft(), 'review several symbols');
  const pick = i => run(`document.querySelector('#expression-preview [data-symbol="${i}"]').click()`);
  const type = value => run(`(() => {
    const input = document.getElementById('ink-input');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input'));
  })()`);
  const readEdit = () => run(`(() => {
    const get = id => document.getElementById(id);
    return [get('source-editor').value, get('expression-preview').dataset.mathSource,
      get('ink-keep').getAttribute('aria-label'), get('ink-undo').hidden];
  })()`);
  await pick(0);
  await type('q');
  await pick(1);
  await type('p');
  assert.deepEqual(await readEdit(), [draft, draft.replace('pq', 'qp'), '应用全部 2 处修改', true]);
  await type('bad');
  await pick(2);
  assert(await run("document.getElementById('ink-error').offsetWidth"));
  assert.equal(await run("document.getElementById('ink-input').value"), 'bad');
  await click('ink-dismiss');
  assert.deepEqual((await readEdit()).slice(0, 2), [draft, draft]);
  await pick(1);
  await run("document.querySelector('#ink-level [data-level=sub]').click()");
  await pick(2);
  await click('ink-mark');
  assert.equal(await run("document.querySelector('#palette-choices [aria-current]').value"), 'bar');
  assert.equal(await run("document.querySelectorAll('#palette-choices button .katex').length"), 10);
  // Tall invisible KaTeX struts must not intercept the preceding row.
  assert.deepEqual(await run(`(() => {
    const misses = [];
    for (const control of document.querySelectorAll('#palette-choices button')) {
      const { left, top, width, height } = control.getBoundingClientRect();
      for (const k of [0.25, 0.5, 0.75]) {
        const hit = document.elementFromPoint(left + width * 0.5, top + height * k);
        if (hit?.closest('button') !== control) misses.push(control.value);
      }
    }
    return misses;
  })()`), []);
  await run("document.querySelector('#palette-choices button[value=tilde]').click()");
  const edited = String.raw`$$\frac{p_{q}}{\tilde{s}}$$`;
  assert.deepEqual(await readEdit(), [draft, edited, '应用全部 2 处修改', true]);
  await click('ink-keep');
  assert.deepEqual((await readEdit()).slice(0, 2), [edited, edited]);
  await click('ink-undo');
  assert.equal(await run("document.getElementById('ink-undo').hidden"), true);
  assert.deepEqual((await readEdit()).slice(0, 2), [draft, draft]);
  assert.equal(calls.length, 11);
  manager.dispose();
  console.log('Formula close-ups passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
