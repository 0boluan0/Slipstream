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
const run = code => card.webContents.executeJavaScript(code);
const click = id => run(`document.getElementById(${JSON.stringify(id)}).click()`);
async function until(check, label) {
  const end = Date.now() + 5000;
  while (Date.now() < end) { if (await check()) return; await pause(30); }
  throw new Error('Timeout waiting for ' + label);
}

app.whenReady().then(async () => {
  app.dock?.hide();
  const text = String.raw`Service credits. $$p(t) = \begin{cases} t/2 & t \le 8 \\ 10 & t > 8 \end{cases}$$`;
  const translation = text.replace('Service credits.', '服务积分。');
  const calls = [], copies = [];
  manager = createReadingPins({ BrowserWindow: Hidden, ipcMain, screen, getMainWindow: () => null,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'test' }),
    copyText: value => copies.push(value),
    processReadingText: async options => {
      const { kind, question } = options;
      calls.push({ kind, question });
      if (kind === 'clarify') return { lookup: { kind: 'clarification', quote: '', sourceQuote: text,
        meaning: '按第一行算。', question } };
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
  manager.dispose();
  console.log('Local case checks passed');
  app.exit(0);
}).catch(error => { console.error(error); manager?.dispose(); app.exit(1); });
