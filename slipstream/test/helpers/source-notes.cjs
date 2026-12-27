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

app.whenReady().then(async () => {
  app.dock?.hide();
  let text = String.raw`Service credits. $$p(t) = \begin{cases} t/2 & t \le 8 \\ 10 & t > 8 \end{cases}$$`;
  let translation = text.replace('Service credits.', '服务积分。');
  let reply = '按第一行算。';
  let pendingTranslation, pendingSecond, reportStage;
  const calls = [], copies = [];
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'test' }),
    copyText: value => copies.push(value),
    processReadingText: async options => {
      const { kind, question } = options;
      calls.push({ kind, question });
      if (kind === 'clarify') {
        const { focus } = options;
        const quote = focus ? focus.translation.slice(focus.start, focus.end) : '';
        return { lookup: { kind: 'clarification', quote, sourceQuote: text, meaning: reply, question } };
      }
      if (pendingTranslation) {
        reportStage = options.onLocalStage;
        reportStage('verifying');
        await (options.text === 'A second paragraph is pending.' ? pendingSecond : pendingTranslation);
      }
      return { translation, terms: [] };
    },
  });
  assert.ok(manager.openText(text).success);
  const phase = () => run('window.readingPin.act("ready").then(r => r.state.phase)');
  await until(async () => await phase() === 'done', 'translated card');
  const check = (source) => run('(() => { const panel = document.querySelector(".case-check"); ' + source + ' })()');
  assert.equal(await check('return panel?.open'), false);
  await check('panel.querySelector("summary").click()');
  await until(() => check('return panel.open'), 'open check');
  const result = () => check('return panel.querySelector("output").innerText');
  assert.match(await result(), /第 1 行.*4/su);
  const change = text => check(`const field=panel.querySelector('input'); field.focus();
    field.value=${JSON.stringify(text)}; field.dispatchEvent(new Event('input', {bubbles:true}));`);
  await change('9.75');
  assert.match(await result(), /第 2 行.*10/su);
  await change('1+2');
  assert.doesNotMatch(await result(), /第 \d 行/u);
  await change('5.25');
  assert.match(await result(), /21\/8/u);
  await click('tab-parallel');
  assert.equal(await check('return panel.querySelector("input").value'), '5.25');
  await click('copy');
  await until(() => copies.length, 'copy');
  assert.deepEqual(copies, [translation]);
  assert.deepEqual(calls, [{ kind: 'translate', question: undefined }]);
  await check('panel.querySelector("input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))');
  assert.equal(await check('return panel.open'), false);
  assert.equal(await check('return document.activeElement === panel.querySelector("summary")'), true);
  await run('document.querySelector(".ask-paragraph").click()');
  await until(() => run('document.activeElement.id === "clarify-question"'), 'composer');
  await run(`const question = document.getElementById("clarify-question");
    question.value="八用哪一条？"; question.dispatchEvent(new Event("input", {bubbles:true}));
    document.querySelector("#clarify-form").requestSubmit()`);
  await until(() => run('document.getElementById("lookup-meaning").innerText.includes("按第一行算")'), 'reply');
  const evidence = await run('document.getElementById("case-evidence").innerText');
  assert.match(evidence, /t = 8.*第 1 行.*4/su);
  assert.doesNotMatch(evidence, /5\.25/u);
  assert.deepEqual(calls[1], { kind: 'clarify', question: '八用哪一条？' });
  assert.equal(calls.length, 2);
  await run(`const followup = document.getElementById("clarify-question");
    followup.value="t=6 呢？"; followup.dispatchEvent(new Event("input", {bubbles:true}));
    document.querySelector("#clarify-form").requestSubmit()`);
  await until(() => run('window.readingPin.act("ready").then(r => r.state.lookupStatus === "done" && r.state.lookup.question === "t=6 呢？")'), 'next reply');
  const changed = await run('document.getElementById("case-evidence").innerText');
  assert.match(changed, /t = 6.*第 1 行.*3/su);
  assert.doesNotMatch(changed, /t = 8|5\.25/u);
  assert.equal(calls.length, 3);
  manager.clear();
  text = 'The parts will be replaced by the supplier only after we confirm the fault.';
  translation = '我们确认故障后，供应商才会更换零件。';
  reply = '供应商负责更换零件。原文还提到，我们要先确认故障，之后才会更换零件。';
  assert.ok(manager.openText(text).success);
  await until(async () => await phase() === 'done', 'second card');
  const tips = selector => run(`document.querySelector("${selector} .sentence-notes")?.offsetWidth > 0`);
  assert.equal(await tips('.segment'), false);
  const intro = () => run('!!document.querySelector(".segment-tools .check-condition")?.offsetWidth');
  assert.ok(await intro(), 'can check conditions before asking anything');
  await run('document.querySelector(".check-condition").click()');
  await until(() => run('document.querySelector(".segment .condition-check")?.open && document.activeElement.matches(".segment .condition-check summary")'), 'direct condition');
  assert.equal(await intro(), false);
  assert.ok(await tips('.segment'));
  assert.equal(calls.length, 4);
  await run('document.querySelector(".segment .condition-check summary").click(); document.querySelector(".source-toggle").click()');
  assert.ok(await intro());
  await run('document.querySelector(".source-toggle").click()');
  assert.ok(await tips('.segment'), 'structural hints accompany the original');
  const fits = () => run(`(() => {
    const area = document.getElementById('scroll-area');
    const content = document.getElementById('reading-content');
    const padding = parseFloat(getComputedStyle(area).paddingBottom);
    const gap = area.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom;
    return Math.abs(gap - padding) <= 1 && area.scrollTop === 0;
  })()`);
  await until(fits, 'automatic source sizing');
  const folded = card.getContentSize()[1];
  await run('document.querySelector(".segment .condition-check summary").click()');
  await until(async () => card.getContentSize()[1] > folded && await fits(), 'expanding the condition refits the card');
  await run('document.querySelector(".segment .condition-check summary").click()');
  await until(() => card.getContentSize()[1] === folded, 'return to the folded source height');
  async function inspectCondition(root) {
    const inspect = code => run('(() => { const root = document.querySelector("' + root +
      '"), panel = root.querySelector(".condition-check"); ' + code + ' })()');
    assert.equal(await inspect('return panel?.open'), false);
    const before = calls.length;
    if (root === '#lookup-body') {
      card.emit('will-resize', {}, card.getBounds());
      card.setContentSize(345, 265);
      await until(() => run('innerHeight < 270 && innerWidth === 345'), 'low comparison');
    }
    await inspect('panel.querySelector("summary").click()');
    await until(() => inspect('return panel.open && panel.querySelector("button").offsetHeight > 0'), 'open condition');
    assert.match(await inspect('return panel.querySelector("[role=status]").textContent'), /先发生|已经发生/);
    await inspect('const b = panel.querySelectorAll("button")[1]; b.focus(); b.click()');
    assert.match(await inspect('return panel.querySelector("[role=status]").textContent'), /不能保证/);
    assert.equal(await inspect('return panel.querySelectorAll("button")[1].getAttribute("aria-pressed")'), 'true');
    assert.equal(await inspect('return Array.from(root.querySelectorAll("[data-clause=right]"), n=>n.textContent).join("")'), 'we confirm the fault');
    await until(() => inspect(`return Array.from(panel.querySelectorAll("button, [role=status]")).every(el => {
      const box = el.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].every(y => el.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    })`), 'the source does not cover the hypothesis controls or the result');
    await inspect('panel.querySelector("button").focus();panel.querySelector("button").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
    assert.ok(await inspect('return !panel.open && document.activeElement === panel.querySelector("summary")'));
    assert.equal(calls.length, before);
  }
  await inspectCondition('.segment');
  const checkShort = async () => {
    card.emit('will-resize', {}, card.getBounds());
    card.setContentSize(280, 335);
    await run('document.querySelector("#compare-translation").open = false');
    await until(() => run('innerHeight < 360 && !document.querySelector("#compare-translation").open'), 'short card');
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    await run('document.querySelector("#compare-translation summary").click()');
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
    assert.ok(await run(`(() => {
      const source = document.getElementById('clarify-source').getBoundingClientRect();
      const label = document.querySelector('#compare-translation summary').getBoundingClientRect();
      const frame = document.getElementById('lookup-panel').getBoundingClientRect();
      const quote = (document.querySelector('#clarify-translation mark') || document.getElementById('clarify-translation')).getBoundingClientRect();
      return label.top >= source.bottom && quote.top >= source.bottom && quote.bottom <= frame.bottom;
    })()`), 'the pinned original does not cover the translation label or selection');
  };
  const selectAcross = async selector => {
    assert.equal(await run(`document.querySelector("${selector}").textContent`), text);
    await run(`(() => {
      const [subject, limit] = document.querySelectorAll("${selector} mark");
      getSelection().setBaseAndExtent(subject.firstChild, 4, limit.firstChild, 4);
    })()`);
    const expected = text.slice(4, text.indexOf('only') + 4);
    await until(() => run(`!document.querySelector('#selection-bar').hidden &&
      document.querySelector('#selection-preview').textContent === ${JSON.stringify(expected)}`), 'selection across marks');
    await run('getSelection().removeAllRanges()');
    await run(`(() => {
      const left = document.querySelector("${selector} span[data-clause=left]").firstChild;
      const right = document.querySelector("${selector} span[data-clause=right]").firstChild;
      getSelection().setBaseAndExtent(right, 10, left, left.data.indexOf('supplier'));
    })()`);
    await until(() => run(`!document.querySelector('#selection-bar').hidden &&
      document.querySelector('#selection-preview').textContent === "supplier only after we confirm"`), 'partial spans across the connective');
    await run('getSelection().removeAllRanges()');
  };
  await selectAcross('.source-paragraph');
  await click('copy');
  await until(() => copies.length === 2, 'plain translation copy');
  assert.equal(copies[1], translation);
  assert.equal(calls.length, 4);
  await run('document.querySelector(".segment .condition-check summary").click()');
  await until(() => run('document.querySelector(".source-paragraph").dataset.assume === "right"'), 'reopen on the chosen side');
  await run('document.querySelector(".ask-paragraph").click()');
  await until(() => run('document.activeElement.id === "clarify-question"'), 'question about the passage');
  await run('document.getElementById("clarify-question").value="是什么时候更换？"; document.querySelector("#clarify-form").requestSubmit()');
  await until(() => run('document.querySelector("#lookup-meaning").innerText.includes("供应商")'), 'paragraph');
  const shortcut = () => run('!!document.getElementById("check-direction")?.offsetWidth');
  assert.equal(await shortcut(), false, 'do not repeat a condition already open above the answer');
  await click('clarify-compare');
  const side = selector => run(`document.querySelector("${selector}").dataset.assume`);
  assert.equal(await side('#clarify-source'), 'right', 'keep the chosen hypothesis when comparing the answer');
  await run('document.querySelector("#lookup-body .condition-check button").click()');
  await click('clarify-compare');
  assert.equal(await side('.source-paragraph'), 'left', 'bring the changed hypothesis back to the paragraph');
  assert.equal(calls.length, 5);
  await run('document.querySelector(".segment .condition-check button:last-child").click()');
  await run('document.querySelector(".source-toggle").click()');
  assert.ok(await shortcut(), 'offer the condition beside the answer');
  assert.match(await run('document.getElementById("check-direction").innerText'), /英文/);
  assert.match(await run('document.getElementById("lookup-title").innerText'), /条件/);
  await click('check-direction');
  await until(() => run('document.querySelector("#lookup-body .condition-check")?.open && document.activeElement.matches(".condition-check summary")'), 'one click from answer to condition');
  assert.equal(await shortcut(), false, 'avoid duplicate notes');
  assert.equal(await side('#clarify-source'), 'right', 'also keep the choice through the answer shortcut');
  await click('clarify-compare');
  assert.ok(await shortcut());
  assert.equal(calls.length, 5);
  await click('clarify-compare');
  assert.ok(await tips('#lookup-body'));
  await inspectCondition('#lookup-body');
  await selectAcross('#clarify-source');
  await checkShort();
  await click('clarify-compare');
  assert.equal(await tips('#lookup-body'), false);
  assert.equal(calls.length, 5);
  await click('lookup-close');
  await run(`(() => {
    const node = document.querySelector('.translation-paragraph').firstChild;
    const start = node.data.indexOf('供应商');
    getSelection().setBaseAndExtent(node, start, node, start + 3);
  })()`);
  await until(() => run('!document.getElementById("selection-bar").hidden'), 'Chinese phrase');
  await click('lookup-selection');
  await until(() => run('window.readingPin.act("ready").then(r => r.state.lookup?.quote === "供应商" && r.state.lookupStatus === "done")'), 'phrase');
  assert.equal(await shortcut(), false);
  assert.doesNotMatch(await run('document.getElementById("lookup-title").innerText'), /条件/);
  await click('clarify-compare');
  const visible = id => run(`(() => {
    const label = document.getElementById("${id}");
    return !!label.offsetWidth && label.innerText.includes("供应商");
  })()`);
  assert.ok(await visible('lookup-quote'), 'sentence notes must not hide a Chinese selection');
  await run('document.getElementById("clarify-question").value="他们做什么？"; document.querySelector("#clarify-form").requestSubmit()');
  await until(() => run('window.readingPin.act("ready").then(r => r.state.lookup?.question === "他们做什么？" && r.state.lookupStatus === "done")'), 'question');
  await click('clarify-compare');
  assert.ok(await visible('clarify-focus'), 'keep the Chinese selection next to its question');
  assert.equal(calls.length, 7);
  assert.equal(await run('document.querySelector("#clarify-translation mark.original-phrase")?.textContent'),
    '供应商', 'show the exact wording the reader asked about');
  assert.equal(await run('document.querySelector("#clarify-translation").textContent'), translation);
  await checkShort();
  await run(`(() => {
    const panel = document.querySelector('#lookup-body .condition-check');
    panel.querySelector('summary').click();
    panel.querySelectorAll('button')[1].click();
  })()`);
  await until(() => run('document.querySelector("#clarify-source").dataset.assume === "right"'), 'reverse relation');
  await run(`(() => {
    const field = document.getElementById('clarify-question');
    field.value = '我还想问';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    const node = document.querySelector('#clarify-translation').firstChild;
    const start = node.data.indexOf('故障');
    getSelection().setBaseAndExtent(node, start, node, start + 2);
  })()`);
  await until(() => run('!document.getElementById("selection-bar").hidden && document.getElementById("selection-preview").textContent === "故障"'), 'second phrase');
  await click('lookup-selection');
  await until(() => run('window.readingPin.act("ready").then(r => r.state.lookup?.quote === "故障" && r.state.lookupStatus === "done")'), 'child');
  assert.equal(calls.length, 8);
  await click('lookup-back');
  await until(() => run('document.getElementById("compare-translation").open && !document.getElementById("clarify-source").hidden'), 'back to Chinese context');
  assert.equal(await run('document.querySelector("#lookup-body .condition-check").open'), true);
  assert.equal(await run('document.querySelector("#clarify-source").dataset.assume'), 'right');
  assert.equal(await run('document.getElementById("clarify-question").value'), '我还想问');
  assert.equal(await run('document.getElementById("lookup-quote").innerText'), '他们做什么？');
  assert.equal(calls.length, 8, 'returning needs no new translation or answer');
  manager.clear();

  // The last sentence can finish while the reader is selecting its subject.
  let finish, finishSecond;
  pendingTranslation = new Promise(resolve => { finish = resolve; });
  pendingSecond = new Promise(resolve => { finishSecond = resolve; });
  const stage = () => run('document.getElementById("reading-stage").innerText');
  assert.ok(manager.openText(text + '\n\nA second paragraph is pending.').success);
  await until(async () => await stage() === '正在校验本机阅读包', 'checking local reader');
  assert(await run('document.querySelectorAll(".source-paragraph:not([hidden])").length === 2'));
  assert(await run('[...document.querySelectorAll(".translation-paragraph")].every(node => !node.offsetHeight)'));
  reportStage('ready');
  finish();
  await until(() => run('document.querySelector(".translation-paragraph").offsetHeight > 0'), 'first translation');
  assert(await run('document.querySelectorAll(".source-paragraph")[1].offsetWidth'), 'keep the pending paragraph readable');
  await run(`(() => {
    const node = document.querySelectorAll('.source-paragraph')[1].firstChild;
    getSelection().setBaseAndExtent(node, 2, node, 8);
  })()`);
  await until(() => run('document.getElementById("selection-preview").textContent === "second"'), 'selected within next paragraph');
  finishSecond();
  await until(async () => await phase() === 'done', 'second translation');
  assert.equal(await run('getSelection().toString()'), 'second');
  assert(await run('document.querySelectorAll(".source-paragraph")[1].offsetWidth'));
  manager.clear();
  pendingTranslation = new Promise(resolve => { finish = resolve; });
  translation = '这批设备维修前，务必先仔细核对具体部件。'.repeat(24) + '需要更换零件。';
  assert.ok(manager.openText(text).success);
  await until(() => run('document.querySelector(".source-paragraph")?.textContent.startsWith("The parts")'), 'pending source');
  assert(await run('document.querySelector(".source-paragraph").offsetWidth && document.getElementById("reading-stage").offsetWidth'),
    'see the selected sentence without switching tabs while waiting');
  await run(`(() => {
    const paragraph = document.querySelector('.source-paragraph');
    const node = (paragraph.querySelector('mark') || paragraph).firstChild;
    getSelection().setBaseAndExtent(node, 4, node, 9);
  })()`);
  await until(() => run('document.querySelector("#selection-preview").textContent === "parts"'), 'selection in progress');
  reportStage('starting');
  await until(async () => await stage() === '正在启动本机阅读', 'starting local reader');
  reportStage('ready');
  await until(async () => await stage() === '正在翻译', 'normal translation resumed');
  assert.equal(await run('getSelection().toString()'), 'parts');
  finish();
  await until(async () => await phase() === 'done' && await tips('.segment'), 'notes after translation');
  assert.equal(await run('getSelection().toString()'), 'parts', 'translation must leave the selection intact');
  assert(await run('document.querySelector(".source-paragraph").offsetWidth && document.getElementById("loading").hidden'));
  await until(() => run('!!document.getElementById("ask-selection").offsetWidth'), 'ask without reselecting');
  await run('getSelection().removeAllRanges()');
  await click('tab-parallel');
  card.emit('will-resize', {}, card.getBounds());
  async function resize(width, height) {
    card.setContentSize(width, height);
    await until(() => run(`innerWidth === ${width} && innerHeight === ${height}`), 'card resize');
    await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  }
  await resize(434, 680);
  await run(`(() => {
    const node = document.querySelector('.translation-paragraph').firstChild;
    const at = node.data.indexOf('零件');
    getSelection().setBaseAndExtent(node, at, node, at + 2);
  })()`);
  await until(() => run('document.querySelector("#selection-preview").textContent === "零件"'), 'last translated phrase');
  await click('lookup-selection');
  await until(() => run('window.readingPin.act("ready").then(r => r.state.lookup?.quote === "零件" && r.state.lookupStatus === "done")'), 'last phrase reply');
  await click('clarify-compare');
  assert.equal(await run('document.getElementById("compare-translation").open'), false);
  await run('document.querySelector("#compare-translation summary").click()');
  await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
  const showsLastWord = () => run(`(() => {
    const paragraph = document.getElementById('clarify-translation');
    const bounds = paragraph.getBoundingClientRect();
    const target = paragraph.querySelector('mark').getBoundingClientRect();
    const pane = document.getElementById('lookup-body').getBoundingClientRect();
    const panel = document.getElementById('lookup-panel').getBoundingClientRect();
    const source = document.getElementById('clarify-source').getBoundingClientRect();
    return target.top >= Math.max(bounds.top, pane.top, panel.top, source.bottom)
      && target.bottom <= Math.min(bounds.bottom, pane.bottom, panel.bottom, innerHeight);
  })()`);
  assert.ok(await showsLastWord(), 'opening a long translation should show the phrase the reader selected');
  await resize(322, 474);
  assert.ok(await showsLastWord(), 'keep the highlighted word in view when the paragraph wraps');
  await click('larger');
  await until(showsLastWord, 'selected word at larger font size');
  await resize(280, 335);
  await click('larger');
  await until(showsLastWord, 'larger font in a short card');
  await resize(284, 560);
  await click('larger');
  await until(showsLastWord, 'selected word after switching back to a tall card');
  await run('document.getElementById("clarify-translation").scrollTop = 0');
  await resize(372, 562);
  assert.equal(await run('document.getElementById("clarify-translation").scrollTop'), 0,
    'respect scrolling away to read the context');
  manager.dispose();
  console.log('Local source notes passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
