'use strict';

// Regression checks for the 2026-09-18 real-paper audit. Provider output here is
// deterministic; this checks interactions, not translation or OCR quality.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');
const { createReadingReferenceStore } = require('../src/main/reading-reference-store');
const { createReadingProcessor } = require('../src/main/reading-service');

const work = process.env.SLIPSTREAM_READING_TEST_WORK
  || fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-usability-'));
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const js = (window, code) => window.webContents.executeJavaScript(code);
const snapshot = (window) => js(window, 'window.readingPin.act("ready").then(r => r.state)');
async function until(predicate, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await predicate()) return; await pause(30); }
  throw new Error(`Timed out: ${label}`);
}
// The main process can finish a local reply before its final state has
// painted. Wait for the same translated segments in the card we interact with.
async function translated(window) {
  const card = await snapshot(window);
  if (card?.phase !== 'done' || !card.segments.length) return false;
  const count = await js(window, `[...document.querySelectorAll('.segment[data-status="done"] .translation-paragraph')]
    .filter(node => node.getClientRects().length && node.textContent.trim()).length`);
  return count === card.segments.length;
}
let manager;
const failures = [];
async function check(label, test) {
  try { await test(); console.log(`ok - ${label}`); }
  catch (error) { failures.push(label); console.error(`FAIL - ${label}: ${error.message}`); }
}
setTimeout(() => { console.error('Usability check timed out.'); app.exit(1); }, 45000).unref();

app.whenReady().then(async () => {
  const store = createReadingReferenceStore(path.join(work, 'references'));
  const paper = await store.create('Adam · regression');
  let lookupGate;
  let lookupCalls = 0;
  const provider = createReadingProcessor(async (...args) => {
    const input = JSON.parse(args[4]);
    if (input.excerpt === 'A field in algebra.' || input.excerpt === 'A field in physics.') return JSON.stringify({ translation: '当前段落的概念。', terms: [{ quote: 'field', label: input.excerpt.includes('algebra') ? '域' : '场', role: 'core' }], references: [] });
    if (input.excerpt === 'distance' && !input.selection) return JSON.stringify({ translation: '距离', terms: [] });
    if (input.excerpt === 'length' && !input.selection) return JSON.stringify({ translation: '长度', terms: [] });
    if (input.selection) {
      lookupCalls += 1;
      if (lookupGate) await lookupGate();
      if (input.selection === 'length') return JSON.stringify({ quote: input.selection, meaning: '物体从一端到另一端的距离，也可指持续的时间。', note: '' });
      return JSON.stringify({ quote: input.selection, meaning: input.selection === 'nuisance parameter' ? '相对于目标参数，需要估计的其他参数。' : '这是与原文相关的概念解释，用于检验长解释的滚动与空间。'.repeat(14), note: input.selection === 'nuisance parameter' ? '' : '这里说明这个概念如何出现在当前段落。' });
    }
    return JSON.stringify({ translation: input.excerpt.startsWith('A collider') ? '碰撞变量同时受到两个变量的影响。对它进行条件化可能引入选择偏倚。' : '样本量为 $N$，误差量级为 $1/\\sqrt{N}$。'.repeat(20),
      terms: input.excerpt.includes('root-N consistency') ? [{quote:'root-N consistency', label:'$\\sqrt{N}$ 一致性', role: 'core'}] : [],
      references: input.excerpt.includes('epsilon') ? [{ symbol: 'epsilon', meaning: '稳定常数。', evidence: 'Let epsilon denote a stability constant.' }] : [] });
  });
  const NOTICE_SOURCE = 'A notice card shows a note from the reading service.';
  const notice = '这段译文附带的核对提示。';
  manager = createReadingPins({ BrowserWindow, ipcMain, screen, referenceStore: store,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'custom', activeModel: 'fixture', customEndpointUrl: 'http://127.0.0.1:11434/v1' }),
    getMainWindow: () => null, captureSupported: false,
    processReadingText: async (options) => {
      const result = await provider(options);
      return options.text === NOTICE_SOURCE && result.translation ? { ...result, scopeNotice: notice } : result;
    } });
  // Give a real existing window focus, as when the reader presses 本文速查.
  manager.openText('Let epsilon denote a stability constant. We discuss root-N consistency.');
  const reading = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Slipstream · 阅读卡片');
  await until(() => translated(reading), 'candidate card');
  await check('term buttons render mathematical labels', async () => assert(await js(reading, 'Boolean(document.querySelector(".term-chip .katex"))')));
  manager.openText('We discuss root-N consistency.\n\nWe discuss root-N consistency in a second paragraph.');
  const repeated = BrowserWindow.getAllWindows().find((window) => window !== reading);
  await until(() => translated(repeated), 'repeated concept');
  await check('the same concept appears only once across paragraphs of one card', async () => {
    assert.equal(await js(repeated, 'document.querySelectorAll(".term-chip").length'), 1);
    assert.equal((await snapshot(repeated)).segments.length, 2, 'deduplication must preserve both original paragraphs');
  });
  repeated.close();
  manager.openText('A field in algebra.\n\nA field in physics.');
  const meanings = BrowserWindow.getAllWindows().find((window) => window !== reading);
  await until(() => translated(meanings), 'different senses of one word');
  await check('different Chinese concept names keep separate buttons for the same English word', async () => {
    assert.equal(await js(meanings, 'document.querySelectorAll(".term-chip").length'), 2);
  });
  meanings.close();
  manager.openText(NOTICE_SOURCE);
  const noticeCard = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Slipstream · 阅读卡片' && window !== reading);
  await until(() => translated(noticeCard), 'notice card');
  await check('a notice returned with the translation is shown beside it', async () => {
    assert.equal(await js(noticeCard, 'document.querySelector(".scope-notice")?.textContent || ""'), notice);
    assert.equal(await js(noticeCard, 'document.querySelector(".scope-notice")?.hidden'), false);
  });
  noticeCard.close();
  reading.show();
  reading.focus();
  await manager.openReferences(paper.id);
  const reference = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Slipstream · 本文速查');
  await until(async () => (await snapshot(reference)).referenceOnly && reference.isVisible(), 'reference visible');
  await pause(150);
  await check('first explicit open focuses the reference window', () => assert(reference.isFocused()));
  assert(await js(reference, `window.readingPin.act('reference-save', {paperId: ${JSON.stringify(paper.id)}, entry: {symbol: 'β1', meaning: '一阶矩的衰减率。', origin: 'manual', scope: '', evidence: '', source: ''}})`));
  await until(async () => js(reference, 'document.querySelectorAll("#reference-entries .reference-entry").length === 1'), 'saved entry rendered');
  for (const query of ['β1', 'β₁', '\\beta_1']) {
    await js(reference, `document.getElementById('reference-search').value = ${JSON.stringify(query)}; document.getElementById('reference-search').dispatchEvent(new Event('input'))`);
    await check(`search ${query} finds saved β1`, async () => assert.equal(await js(reference, 'document.querySelectorAll("#reference-entries .reference-entry").length'), 1));
  }
  await check('unrelated pending candidates do not obscure search results', async () => assert(await js(reference, 'document.getElementById("reference-candidates").hidden')));
  await js(reference, 'document.getElementById("reference-search").value = "稳定"; document.getElementById("reference-search").dispatchEvent(new Event("input"))');
  assert(await js(reference, '!document.getElementById("reference-candidates").hidden && document.getElementById("reference-empty").hidden && document.getElementById("reference-accept-all").hidden'));
  await js(reference, 'document.getElementById("reference-search").value = ""; document.getElementById("reference-search").dispatchEvent(new Event("input"))');
  assert(await js(reference, '!document.getElementById("reference-accept-all").hidden && document.getElementById("reference-entries").getBoundingClientRect().top < document.getElementById("reference-candidates").getBoundingClientRect().top'));
  console.log('ok - matching candidates remain searchable; saved entries appear first');

  const longSource = 'nuisance parameter is defined relative to the parameter of interest. ' + 'We estimate the remaining quantities from the available observations. '.repeat(35);
  manager.openText(longSource);
  const longPin = BrowserWindow.getAllWindows().find((window) => window.getTitle() === 'Slipstream · 阅读卡片' && window !== reading);
  await until(() => translated(longPin), 'long paragraph');
  longPin.setSize(460, 540);
  const action = '.segment[data-status="done"] .source-toggle';
  assert(await js(longPin, `Boolean(document.querySelector('${action}')?.getClientRects().length)`), 'source toggle in long paragraph');
  await js(longPin, `document.querySelector('${action}').click()`);
  assert(await js(longPin, `Boolean(document.querySelector('.source-paragraph')?.getClientRects().length)`), 'long original visible');
  await js(longPin, `const paragraph = document.querySelector('.source-paragraph');
    const range = document.createRange(); range.setStart(paragraph.firstChild, 0); range.setEnd(paragraph.firstChild, 18);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.getElementById('scroll-area').scrollTop = 0;`);
  await until(async () => js(longPin, '!document.getElementById("selection-bar").hidden'), 'selection action');
  await check('selected phrase action is visible without scrolling a long card', async () => {
    const bounds = await js(longPin, `(() => { const button = document.getElementById('lookup-selection');
      const r = button.getBoundingClientRect(); const footer = document.querySelector('footer').getBoundingClientRect();
      return {top:r.top, bottom:r.bottom, footer:footer.top, visible:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === button}; })()`);
    assert(bounds.top >= 0 && bounds.bottom <= bounds.footer && bounds.visible, JSON.stringify(bounds));
  });
  await check('selection action remains visible when zoomed to 150%', async () => {
    longPin.webContents.setZoomFactor(1.5);
    await pause(80);
    const visible = await js(longPin, `(() => { const button = document.getElementById('lookup-selection'); const r = button.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === button; })()`);
    longPin.webContents.setZoomFactor(1);
    assert(visible);
  });
  await js(longPin, 'document.getElementById("lookup-selection").click()');
  await until(async () => (await snapshot(longPin)).lookupStatus === 'done', 'manual explanation');
  assert.equal((await snapshot(longPin)).lookup.quote, 'nuisance parameter');
  console.log('ok - selection still sends the exact phrase');
  await check('short inline math has no scrollbar gutter', async () => {
    const gutter = await js(longPin, 'Math.max(...Array.from(document.querySelectorAll(".translation-paragraph .math-inline"), el => el.offsetHeight - el.clientHeight))');
    assert.equal(gutter, 0);
  });
  await check('punctuation stays with a streamed inline formula without changing selection offsets', async () => {
    const result = await js(longPin, `(async () => {
      const host = document.createElement('p');
      host.className = 'translation-paragraph';
      host.style.cssText = 'position:fixed;visibility:hidden;top:0;left:0;font-size:18px';
      document.body.append(host);
      try {
        const first = '代入后满足 $y=ax+b$';
        window.renderReadingMath(host, first, { append: true });
        window.renderReadingMath(host, first + '，其中', { append: true });
        const formula = host.querySelector('.math-inline');
        const range = new Range();
        range.setStart(host.lastChild, 0);
        range.setEnd(host.lastChild, 1);
        void host.offsetWidth;
        await document.fonts.ready;
        let orphaned = 0;
        for (let width = 128; width <= 255; ++width) {
          host.style.width = width + 'px';
          const end = range.getBoundingClientRect();
          const math = formula.querySelector('.katex').getBoundingClientRect();
          if (end.top + end.height / 2 > math.bottom + 1 || host.scrollWidth > width + 1) ++orphaned;
        }
        const mark = window.readingMathSelection(host, range).text;
        range.selectNodeContents(formula);
        const tex = window.readingMathSelection(host, range).text;
        range.selectNodeContents(host);
        return [orphaned, mark, tex, window.readingMathSelection(host, range).text];
      } finally { host.remove(); }
    })()`);
    assert.deepEqual(result, [0, '，', '$y=ax+b$', '代入后满足 $y=ax+b$，其中']);
  });
  await check('long inline math remains horizontally scrollable', async () => {
    assert(await js(longPin, `(() => { const host = document.getElementById('lookup-meaning');
      window.renderReadingMath(host, '$' + 'x+'.repeat(100) + 'y$'); const formula = host.querySelector('.math-inline');
      formula.scrollLeft = 80; return formula.scrollWidth > formula.clientWidth && formula.scrollLeft > 0; })()`));
  });
  await check('cropped display math explains horizontal scrolling', async () => {
    assert(await js(longPin, `new Promise(resolve => {
      const paragraph = document.querySelector('.translation-paragraph');
      window.renderReadingMath(paragraph, '$$' + 'x+'.repeat(100) + 'y$$');
      window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => resolve([...document.querySelectorAll('.math-scroll-hint')]
        .some(hint => !hint.hidden && hint.textContent.includes('长公式'))));
    })`));
  });
  await check('numbered long math exposes working pan buttons', async () => {
    assert(await js(longPin, `new Promise(resolve => {
      const paragraph = document.querySelector('.translation-paragraph');
      window.renderReadingMath(paragraph, '$$' + 'x+'.repeat(100) + 'y\\\\tag{10}$$');
      window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => {
        const section = paragraph.closest('.segment');
        const scroller = section.querySelector('.translation-paragraph .math-scroll');
        const hint = section.querySelector('.math-scroll-hint');
        const right = hint.querySelector('button[aria-label^="向右"]');
        if (!scroller || hint.hidden || right.disabled || scroller.scrollWidth <= scroller.clientWidth) return resolve(false);
        right.click();
        resolve(scroller.scrollLeft > 0 && !hint.querySelector('button[aria-label^="向左"]').disabled);
      });
    })`));
  });
  manager.openText('A collider is influenced by two variables. Conditioning can introduce selection bias.');
  const compact = BrowserWindow.getAllWindows().find((window) => window !== reading && window !== longPin && window !== reference);
  await until(async () => await translated(compact) && compact.getBounds().height < 500, 'compact translation');
  const compactHeight = compact.getBounds().height;
  await check('the last translated line fits above the footer', async () => {
    const room = await js(compact, `document.querySelector('footer').getBoundingClientRect().top
      - document.querySelector('.translation-paragraph').getBoundingClientRect().bottom`);
    assert(room >= 12, 'keep space below the last line');
  });
  const compactArea = screen.getDisplayMatching(compact.getBounds()).workArea;
  const compactY = compactArea.y + compactArea.height - compactHeight;
  compact.setPosition(compact.getBounds().x, compactY);
  const select = async (quote) => {
    const current = await snapshot(compact);
    const start = current.sourceText.indexOf(quote);
    await js(compact, `window.readingPin.act('lookup', ${JSON.stringify({ revision: current.revision, segmentId: 0, start, end: start + quote.length })})`);
    await until(async () => (await snapshot(compact)).lookupStatus === 'done', 'lookup completed');
  };
  await select('collider');
  await check('opening an explanation expands an automatically fitted small card', () => {
    const area = screen.getDisplayMatching(compact.getBounds()).workArea;
    assert(compact.getBounds().height >= Math.min(640, area.height));
  });
  await check('reading font controls also enlarge explanations and contextual notes', async () => {
    const size = () => js(compact, `[getComputedStyle(document.getElementById('lookup-meaning')).fontSize, getComputedStyle(document.getElementById('lookup-note')).fontSize].map(parseFloat)`);
    const before = await size();
    await js(compact, 'document.getElementById("larger").click()');
    const after = await size();
    assert(after.every((value, i) => value > before[i]));
  });
  await js(compact, 'document.getElementById("lookup-panel").scrollTop = 150');
  assert(await js(compact, 'document.getElementById("lookup-panel").scrollTop > 0'));
  await select('selection bias');
  await check('a different concept starts at the beginning of its explanation', async () => {
    assert.equal(await js(compact, 'document.getElementById("lookup-panel").scrollTop'), 0);
  });
  await js(compact, 'document.getElementById("lookup-close").click()');
  await check('closing the explanation restores the compact reading height', () => assert.equal(compact.getBounds().height, compactHeight));
  assert.equal(compact.getBounds().y, compactY, 'closing should restore the original position after an automatic screen-edge adjustment');
  await select('collider');
  compact.setPosition(compact.getBounds().x, compactArea.y);
  await js(compact, 'document.getElementById("lookup-close").click()');
  assert.equal(compact.getBounds().y, compactArea.y, 'closing must preserve a position the reader moved to');
  compact.emit('will-resize', {}, compact.getBounds());
  compact.setSize(460, 410);
  await select('collider');
  await check('an explicitly resized card keeps the reader chosen size', () => assert.equal(compact.getBounds().height, 410));
  await js(compact, 'document.getElementById("lookup-close").click()');
  assert.equal(compact.getBounds().height, 410);
  for (const width of [460, 344]) {
    const previousWindows = new Set(BrowserWindow.getAllWindows());
    // Leave room above the selection to scroll to either edge, even with a one-line toolbar.
    manager.openText('Let us first review the assumptions on the sample and the rate of convergence. We discuss root-N consistency in this paragraph.\n\nWe then consider another part of the argument.');
    const shortPin = BrowserWindow.getAllWindows().find(window => !previousWindows.has(window));
    await until(() => translated(shortPin), 'short-window translation');
    await js(shortPin, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    shortPin.emit('will-resize', {}, shortPin.getBounds());
    shortPin.setSize(width, 220);
    await until(async () => js(shortPin, 'innerHeight === 220'), 'manually resized short viewport');
    await js(shortPin, `document.getElementById('tab-parallel').click();
      for (let i = 0; i < 8; i++) document.getElementById('larger').click();`);
    const clickVisible = async (id) => {
      const point = await js(shortPin, `(() => { const button = document.getElementById(${JSON.stringify(id)});
        const rect = button.getBoundingClientRect(); const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        return { x, y, visible: rect.top >= 0 && rect.bottom <= innerHeight, hit: button.contains(document.elementFromPoint(x, y)) }; })()`);
      assert(point.visible && point.hit, `${id} must be visibly clickable: ${JSON.stringify(point)}`);
      shortPin.focus();
      shortPin.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1 });
      shortPin.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(point.x), y: Math.round(point.y), button: 'left', clickCount: 1 });
    };
    for (const escape of [false, true]) {
      await js(shortPin, `(() => { document.getElementById('reading-content').focus({ preventScroll: true });
        const paragraph = document.querySelector('.source-paragraph');
        const start = paragraph.firstChild.textContent.indexOf('root-N consistency');
        const range = document.createRange(); range.setStart(paragraph.firstChild, start); range.setEnd(paragraph.firstChild, start + 18);
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        const main = document.getElementById("scroll-area");
        main.scrollTop += range.getBoundingClientRect().top - main.getBoundingClientRect().top - 10;
        window.scrollTo(0, window.scrollY + range.getBoundingClientRect().top - ${escape ? 116 : 28}); })()`);
      await until(async () => js(shortPin, '!document.getElementById("selection-bar").hidden'), 'visible selection action');
      const origin = await js(shortPin, `(() => {
        const range = window.getSelection().getRangeAt(0);
        const visible = [...range.getClientRects()].every(r =>
          [r.top + 2, r.bottom - 2].every(y => document.elementFromPoint(r.left + 2, y)?.closest('.source-paragraph')));
        return { page: scrollY, reading: document.getElementById('scroll-area').scrollTop,
          edge: document.getElementById('selection-bar').dataset.edge, visible }; })()`);
      assert(width === 460 ? origin.reading > 0 : origin.page > 0, 'exercise a scrolled reading area and a scrolled document');
      if (width === 344) assert.equal(origin.edge, escape ? 'top' : 'bottom', 'dock clear of the selected text');
      assert(origin.visible, 'each selected line must remain visible above the footer and clear of the toolbar');
      const callsBefore = lookupCalls;
      let releaseLookup;
      if (!escape) lookupGate = () => new Promise(resolve => { releaseLookup = resolve; });
      await clickVisible('lookup-selection');
      if (!escape) {
        await until(async () => releaseLookup && (await snapshot(shortPin)).lookupStatus === 'loading', 'pending selection lookup');
        await js(shortPin, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        await check('a new offscreen lookup reveals its waiting state in a manually shortened window', async () => {
          const visible = await js(shortPin, `(() => { const meaning = document.getElementById('lookup-meaning');
            const rect = meaning.getBoundingClientRect();
            return { text: meaning.textContent, top: rect.top, bottom: rect.bottom, height: innerHeight }; })()`);
          assert(visible.text.includes('正在') && visible.top >= 0 && visible.bottom <= visible.height, JSON.stringify(visible));
        });
        await js(shortPin, `window.scrollTo(0, ${origin.page})`);
        lookupGate = null;
        releaseLookup();
      }
      await until(async () => (await snapshot(shortPin)).lookupStatus === 'done', 'visible selection lookup');
      await js(shortPin, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await check(escape ? 'a cached lookup reveals once without another provider request' : 'completion preserves the reader scroll after the initial reveal', async () => {
        assert.equal(lookupCalls - callsBefore, escape ? 0 : 1);
        if (escape) {
          const rect = await js(shortPin, `(() => { const r = document.getElementById('lookup-title').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: innerHeight }; })()`);
          assert(rect.top >= 0 && rect.bottom <= rect.height, JSON.stringify(rect));
        } else assert(Math.abs(await js(shortPin, 'scrollY') - origin.page) <= 2);
      });
      assert.equal((await snapshot(shortPin)).lookup.quote, 'root-N consistency');
      await js(shortPin, 'window.scrollTo(0, document.documentElement.scrollHeight)');
      if (escape) {
        shortPin.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
        shortPin.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
      } else {
        await js(shortPin, 'document.getElementById("lookup-close").scrollIntoView({ block: "center" })');
        await clickVisible('lookup-close');
      }
      await until(async () => js(shortPin, 'document.getElementById("lookup-panel").hidden'), 'lookup closed');
      await js(shortPin, 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await check(`a visible first-paragraph selection returns after ${escape ? 'Escape' : 'clicking close'} in a manually shortened window`, async () => {
        const restored = await js(shortPin, `(() => { const paragraph = document.querySelector('.source-paragraph');
          const start = paragraph.firstChild.textContent.indexOf('root-N consistency');
          const range = document.createRange(); range.setStart(paragraph.firstChild, start); range.setEnd(paragraph.firstChild, start + 18);
          const rect = range.getBoundingClientRect();
          return { page: scrollY, reading: document.getElementById('scroll-area').scrollTop,
            focused: document.activeElement.id === 'reading-content', visible: rect.top >= 0 && rect.bottom <= innerHeight }; })()`);
        assert(restored.visible && restored.focused, `original=${JSON.stringify(origin)} restored=${JSON.stringify(restored)}`);
        assert(Math.abs(restored.page - origin.page) <= 2, 'return to the same source position at unchanged geometry');
        assert.equal(restored.reading, origin.reading);
      });
    }
    shortPin.close();
  }
  await check('an isolated word fits beside its meaning and asks for a general explanation', async () => {
    const prior = new Set(BrowserWindow.getAllWindows());
    manager.openText('length');
    const entry = BrowserWindow.getAllWindows().find(win => !prior.has(win));
    await until(() => translated(entry), 'translated entry');
    await until(async () => entry.getBounds().height < 350 && await js(entry, 'Boolean(document.querySelector(".segment[data-entry]"))'), 'entry visible and fitted');
    assert(await js(entry, 'document.getElementById("reference-offer").hidden && document.getElementById("reference-extract").hidden'), 'unrelated article candidates stay in the index');
    const result = await js(entry, `(() => {
      const node = q => document.querySelector(q);
      const source = node('.source-paragraph');
      const status = node('#status').textContent;
      const capture = node('.select-context').getClientRects().length;
      const visible = source.getClientRects().length && node('.translation-paragraph').getClientRects().length;
      node('.clarify-paragraph').click();
      return { source: source.innerText, status, visible, capture,
        largerHeadword: parseFloat(getComputedStyle(source).fontSize) > parseFloat(getComputedStyle(node('.translation-paragraph')).fontSize) };
    })()`);
    assert(result.visible && !result.capture && result.largerHeadword);
    assert.equal(result.source, 'length');
    assert.match(result.status, /通用释义/);
    await until(async () => (await snapshot(entry)).lookupStatus === 'done', 'single word explanation');
    const { lookup } = await snapshot(entry);
    assert.equal(lookup.quote, result.source);
    assert.equal(lookup.basis, 'general');
    assert.equal(lookup.sourceQuote, '');
    assert(await js(entry, 'document.getElementById("note-label").hidden'));
    const active = () => js(entry, 'document.querySelector(".clarify-paragraph").getAttribute("aria-pressed")');
    await until(() => js(entry, 'Boolean(document.getElementById("lookup-meaning").innerText.trim())'), 'rendered explanation');
    assert.equal(await active(), 'true', 'the word control should indicate the open explanation');
    assert(entry.getBounds().height <= 450, 'short definitions should stay next to the selection');
    assert(await js(entry, 'document.getElementById("lookup-quote").hidden'), 'no repeated heading');
    await until(() => js(entry, 'document.getElementById("lookup-panel").scrollHeight <= document.getElementById("lookup-panel").clientHeight + 1'), 'short explanation fully visible');
    assert(entry.getBounds().height <= 450, 'the fitted card stays compact');
    const sent = lookupCalls;
    await js(entry, 'document.querySelector(".clarify-paragraph").click()');
    await until(() => js(entry, 'document.getElementById("lookup-panel").hidden'), 'tap the same word control again to dismiss');
    assert.equal(await active(), 'false');
    assert.equal(lookupCalls, sent);
    entry.close();
  });
  await check('a long explanation grows once and scrolls to the last action', async () => {
    const prior = new Set(BrowserWindow.getAllWindows());
    manager.openText('distance');
    const entry = BrowserWindow.getAllWindows().find(win => !prior.has(win));
    await until(async () => await translated(entry) && entry.getBounds().height < 350, 'fitted word');
    const initial = entry.getBounds().height;
    await js(entry, 'document.querySelector(".clarify-paragraph").click()');
    await until(async () => (await snapshot(entry)).lookupStatus === 'done'
      && entry.getBounds().height > 500 && await js(entry, 'innerHeight > 500'), 'expanded long definition');
    assert(entry.getBounds().height <= 680);
    assert(await js(entry, `(() => {
      const panel = document.getElementById('lookup-panel');
      panel.scrollTop = panel.scrollHeight;
      const last = document.getElementById('save-term').getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      return panel.scrollTop > 0 && last.top >= bounds.top && last.bottom <= bounds.bottom + 1;
    })()`), 'last action reachable');
    await js(entry, 'document.querySelector(".clarify-paragraph").click()');
    await until(() => entry.getBounds().height === initial, 'restored original height');
    entry.close();
  });
  manager.dispose();
  async function openHandwrittenNote(source, canRecheck = false) {
    const { nativeImage } = require('electron');
    const destination = { backend: 'on_device', model: 'fixture', endpoint: '' };
    const sent = [];
    manager = createReadingPins({ BrowserWindow, ipcMain, screen, nativeImage,
      getSettings: () => ({ setupMode: 'full', activeBackend: destination.backend, activeModel: destination.model, screenshotReadingMode: 'image' }),
      getMainWindow: () => null, handwritingAvailable: () => true, formulaInkAvailable: () => canRecheck,
      readHandwriting: async () => ({ source }),
      readScreenshot: async ({ transcribedText }) => {
        sent.push(transcribedText);
        return { text: transcribedText, translation: '先检查除数不为零。', terms: [], references: [], uncertain: [] };
      } });
    const width = 480, height = 94;
    const bits = Buffer.alloc(width * height * 4, 255);
    for (let y = height - 8; y < height; y++) {
      for (let x = 200; x < 211; x++) bits.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
    const image = nativeImage.createFromBitmap(bits, { width, height }).toDataURL();
    const prior = new Set(BrowserWindow.getAllWindows());
    assert(manager.openImage({ image, destination, handwriting: 'note' }).pinned);
    const card = BrowserWindow.getAllWindows().find(win => !prior.has(win));
    await until(() => js(card, 'Boolean(document.getElementById("ink-edit")?.getClientRects().length && document.getElementById("notice").innerText)'), 'draft and edge warning');
    // setSize alone does not fire a user resize. Mark the manual choice
    // before a late first-layout measurement can replace it.
    card.emit('will-resize', {}, { ...card.getBounds(), width: 460, height: 416 });
    card.setSize(460, 416);
    await until(() => js(card, 'innerWidth === 460 && innerHeight === 416'), 'shortened note');
    return { card, sent };
  }
  await check('an edge warning leaves the note editable and confirmation in reach', async () => {
    const source = 'Use \\(m \\neq 0\\) before dividing the expression by \\(n\\).';
    const { card, sent } = await openHandwrittenNote(source);
    const edit = async () => js(card, `(() => {
      const get = id => document.getElementById(id);
      get('ink-edit').click();
      const editor = get('source-editor');
      editor.value = editor.value.replace('m ', 'n ');
      editor.dispatchEvent(new Event('input'));
      get('expression-typeset').click();
      const area = get('scroll-area').getBoundingClientRect();
      const actions = ['confirm','review-cancel','notice','expression-preview','source-editor'];
      return actions.every(id => {
        const box = get(id).getBoundingClientRect();
        return box.height && box.top >= area.top && box.bottom <= area.bottom;
      });
    })()`);
    assert(await edit(), 'the warning, preview, editor and both actions must fit without scrolling');
    assert.equal(card.getBounds().height, 416, 'manual height survives automatic layout');
    await js(card, 'document.getElementById("review-cancel").click()');
    await until(() => js(card, 'Boolean(document.getElementById("ink-edit").getClientRects().length)'), 'original draft restored');
    assert.equal(await js(card, 'document.getElementById("source-editor").value'), source);
    assert.deepEqual(sent, []);
    assert(await edit());
    await js(card, 'document.getElementById("confirm").click()');
    await until(() => sent.length, 'corrected text submitted');
    await until(() => translated(card), 'rendered correction');
    assert.deepEqual(sent, [source.replace('m ', 'n ')]);
    const closed = new Promise(resolve => card.once('closed', resolve));
    card.close();
    await closed;
  });
  manager.dispose();
  await check('a symbol correction changes only the selected index and leaves re-reading available', async () => {
    const source = 'Given \\(s \\neq 0\\), use \\(z_{s} + z_{s}\\).';
    const { card, sent } = await openHandwrittenNote(source, true);
    await until(() => js(card, 'document.getElementById("ink-point").getClientRects().length > 0'), 'symbol editor');
    const change = () => js(card, `(() => {
      const get = id => document.getElementById(id);
      get('ink-point').click();
      const variables = [...get('expression-preview').querySelectorAll('[data-symbol]')].filter(n => n.textContent === 's');
      if (variables.length !== 3) throw new Error('Each variable needs its own hit target');
      variables[2].click();
      const sign = [...get('ink-suggestions').children].find(n => n.textContent === '−s');
      sign.click();
      return [get('source-editor').value, get('ink-input').value,
        get('expression-preview').querySelectorAll('[data-recheck]').length];
    })()`);
    const read = () => js(card, 'document.getElementById("source-editor").value');
    const press = id => js(card, 'document.getElementById(' + JSON.stringify(id) + ').click()');
    assert.deepEqual(await change(), [source, '−s', 0]);
    await press('ink-dismiss');
    assert.equal(await read(), source);
    assert.deepEqual(await change(), [source, '−s', 0]);
    await press('ink-keep');
    const edited = source.replace('+ z_{s}', '+ z_{-s}');
    assert.equal(await read(), edited);
    assert.equal(await js(card, 'document.querySelectorAll("#expression-preview [data-recheck]").length'), 2);
    await press('ink-undo');
    assert.equal(await read(), source);
    assert.deepEqual(sent, []);
    await change();
    await press('ink-keep');
    await press('confirm');
    await until(() => translated(card), 'corrected note translated');
    assert.deepEqual(sent, [edited]);
    const closed = new Promise(resolve => card.once('closed', resolve));
    card.close();
    await closed;
  });
  manager.dispose();
  if (!process.env.SLIPSTREAM_READING_TEST_WORK) fs.rmSync(work, { recursive: true, force: true });
  if (failures.length) throw new Error(`${failures.length} usability regressions: ${failures.join('; ')}`);
  console.log('Reading usability regression checks passed (deterministic provider).');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  manager?.dispose();
  if (!process.env.SLIPSTREAM_READING_TEST_WORK) fs.rmSync(work, { recursive: true, force: true });
  app.exit(1);
});
