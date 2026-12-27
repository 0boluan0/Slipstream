'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, screen, nativeTheme, nativeImage } = require('electron');
const { createSupportDiagnostics } = require('../src/main/support-diagnostics');
const { createReadingPins } = require('../src/main/reading-pins');
const { createReadingProcessor } = require('../src/main/reading-service');
const { createTermCardStore } = require('../src/main/term-card-store');
const { createReadingReferenceStore } = require('../src/main/reading-reference-store');
const { createTermLibrary } = require('../src/main/term-library');
const { testProviderReadiness } = require('../src/main/provider-readiness');
const before = process.argv.includes('--before');
const windowsUi = process.platform === 'win32' || process.argv.includes('--windows-ui');
const work = process.env.SLIPSTREAM_READING_TEST_WORK
  || fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-reading-home-'));
function cleanupWork() {
  if (!process.env.SLIPSTREAM_READING_TEST_WORK) fs.rmSync(work, { recursive: true, force: true });
}
const outputIndex = process.argv.indexOf('--output');
const output = outputIndex >= 0 ? path.resolve(process.argv[outputIndex + 1]) : null;
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
nativeTheme.themeSource = 'dark';
const settings = { setupMode: 'full', activeBackend: 'deepseek', activeModel: 'deepseek-v4-flash',
  hasDeepseekApiKey: true, languageHint: 'en', clipboardMonitoring: false,
  privacyNoticeSeen: true, screenshotShortcut: 'Alt+Shift+S', clipboardShortcut: 'Alt+C',
  resultOrder: 'translation-first', runtimeStatus: { trayAvailable: true } };
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  const end = Date.now() + 15000;
  while (Date.now() < end) { if (await predicate()) return; await pause(40); }
  throw new Error(`Timed out: ${label}`);
}
let main;
let pins;
let navigation;
let library;
let providerCalls = 0;
const readerActions = [];
let screenRequests = 0;
const initialModes = [];
let failNextSelection = false;
let heldSelection;
let rejectTextHandoff = false;
let acknowledgeText;
let rejectSetupTrial = false;
let shortcutConflict = false;
let copiedText = '';
let deliveredImage;
const invocations = [];
const quitDecisions = [];
let lastQuitRisk = true;
const js = (code) => main.webContents.executeJavaScript(code);
async function checkSettingsNavigation() {
  const beforeCalls = providerCalls;
  await js('document.querySelector("[data-settings-trigger]").click()');
  await until(() => js('Boolean(document.querySelector(".settings-panel__scroll"))'), 're-open settings');
  const imageStatus = await js('document.querySelector(".settings-capture-status").innerText');
  assert.match(imageStatus, /图片阅读已启用/);
  if (windowsUi) assert.doesNotMatch(imageStatus, /macOS/);
  else assert.match(imageStatus, /粘贴.*屏幕录制权限/);
  const visit = async (id, label) => {
    assert.equal(await js(`Boolean(document.querySelector('[aria-controls="${id}"]'))`), true, label);
    await js(`document.querySelector('[aria-controls="${id}"]').click()`);
    await until(() => js(`(() => {
      const target = document.getElementById('${id}');
      const b = target.getBoundingClientRect();
      const sc = document.querySelector('.settings-panel__scroll').getBoundingClientRect();
      return b.top >= sc.top - 1 && b.bottom <= sc.bottom + 1 && b.height
        && document.activeElement === target
        && document.querySelector('[aria-controls="${id}"]').getAttribute('aria-current') === 'location';
    })()`), label + ' receives visible keyboard focus');
  };
  await visit('preferences-title', 'privacy');
  await js('document.querySelector(".secondary-settings > summary").click()');
  await until(() => js('!document.querySelector(".secondary-settings").open'), 'collapsed preferences');
  await visit('shortcut-settings-title', 'shortcuts in closed preferences');
  await visit('support-diagnostics-title', 'app status');
  await visit('analysis-location-title', 'reading service');
  assert.equal(await js('document.querySelector(".settings-panel__scroll").scrollTop'), 0);
  await js('document.querySelector(".secondary-settings").scrollIntoView()');
  await until(() => js(`document.querySelector('[aria-controls="preferences-title"]').getAttribute('aria-current') === 'location'`), 'navigation follows manual scrolling');
  main.setContentSize(400, 520);
  for (const zoom of [1, 2]) {
    main.webContents.setZoomFactor(zoom);
    await until(() => js(`innerWidth <= ${401 / zoom}`), 'settings viewport');
    assert(await js(`Array.from(document.querySelectorAll('.settings-panel__header button')).every(e => {
      const b = e.getBoundingClientRect();
      return b.width >= 24 && b.height >= 24 && b.left >= 0 && b.right <= innerWidth + 1;
    })`), 'settings navigation fits at ' + zoom + '×');
    await visit('shortcut-settings-title', 'shortcuts at ' + zoom + '×');
    await visit('support-diagnostics-title', 'status at ' + zoom + '×');
  }
  main.webContents.setZoomFactor(1);
  main.setSize(820, 720);
  await js('document.querySelector(".settings-return-button").click()');
  await until(() => js('!document.querySelector(".settings-panel") && Boolean(document.querySelector(".capture-card"))'), 'back from settings');
  assert.equal(providerCalls, beforeCalls);
}

async function checkFirstDraftChoice() {
  const before = providerCalls;
  const openChoice = async () => {
    await js('document.querySelector("[data-settings-trigger]").click()');
    await until(() => js('Boolean(document.querySelector("#handwriting-settings select"))'), 'two installed formula readers');
    return js('document.querySelector("#handwriting-settings select").value');
  };
  const closeSettings = async () => {
    await js('document.querySelector(".settings-return-button").click()');
    await until(() => js('!document.querySelector(".settings-panel") && Boolean(document.getElementById("reading-input"))'),
      'back to selection after a formula preference');
  };
  assert.equal(await openChoice(), 'unimumer');
  await js(`(() => {
    const choice = document.querySelector('#handwriting-settings select');
    choice.value = 'glm';
    choice.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(() => settings.formulaReader === 'glm' && js('!document.querySelector("#handwriting-settings select").disabled'),
    'the app stores the chosen reader');
  await closeSettings();
  assert.equal(await openChoice(), 'glm');
  await closeSettings();
  assert.equal(providerCalls, before, 'changing a local option does not send a reading request');
}

async function checkZoomedCrop() {
  assert(await js('Boolean(document.querySelector(".image-zoom-in"))'), 'preview can magnify a small equation');
  const frame = async () => js(`(() => {
    const r = document.querySelector('.image-surface canvas').getBoundingClientRect();
    const e = document.querySelector('.image-stage');
    return { width: r.width, x: r.x, y: r.y, height: r.height, viewport: e.clientWidth,
      left: e.scrollLeft, total: e.scrollWidth };
  })()`);
  const before = await frame();
  await js('document.querySelector(".image-zoom-in").click()');
  await until(async () => (await frame()).width > before.width * 1.25, 'zoom changed displayed size');
  const zoomed = await frame();
  const box = (dx, dy) => ({ x: Math.round(zoomed.x + zoomed.width * dx), y: Math.round(zoomed.y + zoomed.height * dy) });
  const p = box(.68, .65), q = box(.31, .22);
  main.focus();
  for (const [type, point] of [['mouseDown', p], ['mouseMove', q], ['mouseUp', q]]) {
    main.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
  await until(() => js('Boolean(document.querySelector(".image-crop"))'), 'zoomed reverse drag');
  const mark = () => js('document.querySelector(".image-region [role=status]").textContent');
  const selected = await mark();
  await js('document.querySelector(".image-zoom-fit").click()');
  await until(async () => Math.abs((await frame()).width - before.width) < 1, 'fit after selecting');
  assert.equal(await mark(), selected, 'zoom keeps native pixel coordinates');
  assert(!invocations.includes('reading:open-image'));
  await js('document.querySelector(".image-confirm").click()');
  await until(() => js('!document.querySelector(".image-review")'), 'submit crop');
  const edge = (a, b, span, total) => Math.round((a - b) * total / span);
  const expected = {
    width: edge(p.x, zoomed.x, zoomed.width, 300) - edge(q.x, zoomed.x, zoomed.width, 300),
    height: edge(p.y, zoomed.y, zoomed.height, 90) - edge(q.y, zoomed.y, zoomed.height, 90),
  };
  assert.deepEqual(nativeImage.createFromDataURL(deliveredImage).getSize(), expected);
  assert.equal(invocations.filter(x => x === 'reading:open-image').length, 1);
}

async function showHome() {
  main.show();
  // A reader must see the home before clicking it. Establish a shown, painted
  // renderer before driving the subsequent DOM actions and hide/reload sequence.
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
}
async function shot(window, name) {
  if (!output) return;
  await window.webContents.executeJavaScript('document.fonts.ready');
  await pause(180);
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, name), (await window.webContents.capturePage()).toPNG());
}
const stateOf = (window) => window.webContents.executeJavaScript('window.readingPin.act("ready").then(r => r.state)');
setTimeout(() => { console.error('Reading home check exceeded 90 seconds'); app.exit(1); }, 90000).unref();
app.whenReady().then(async () => {
  const store = createTermCardStore(path.join(work, 'cards'));
  library = createTermLibrary({ BrowserWindow, ipcMain, shell: { showItemInFolder() {} }, dialog: {}, store });
  const provider = createReadingProcessor(async (...args) => {
    providerCalls += 1;
    const input = JSON.parse(args[4]);
    if (input.candidates) return JSON.stringify({ keep: input.candidates.map((_term, index) => index) });
    if (input.selection) return JSON.stringify({ quote: input.selection,
      meaning: input.selection === 'eigenvalue'
        ? '矩阵作用于特征向量时对应的标量倍数。'
        : '特征向量是被矩阵作用后等于自身某个标量倍数的非零向量。',
      note: '本段用 $Av = 2v$ 说明对应的特征值是 $2$。' });
    const first = input.excerpt.startsWith('An eigenvector');
    return JSON.stringify({ translation: first
      ? String.raw`矩阵 $A$ 的特征向量是满足 $Av = \lambda v$ 的非零向量 $v$，其中 $\lambda$ 是某个标量。`
      : String.raw`标量 $\lambda$ 称为与 $v$ 对应的特征值。例如，若 $Av = 2v$，则 $v$ 是特征值为 $2$ 的特征向量。`,
    terms: [{ quote: 'eigenvector', label: '特征向量', role: 'core' }, { quote: 'eigenvalue', label: '特征值', role: 'core' }] });
  });
  pins = createReadingPins({ BrowserWindow, ipcMain, screen, getSettings: () => settings, getMainWindow: () => main,
    onOpenHome: () => navigation.open(),
    onReadingCount: () => navigation?.publish(),
    referenceStore: createReadingReferenceStore(path.join(work, 'references')),
    processReadingText: provider, saveTermCard: input => store.save(input), onOpenLibrary: id => library.open(id),
    requestCapturePermission: async () => { screenRequests += 1; return { granted: false }; },
    captureRegion: async () => { throw new Error('Screenshot fixture must not read the screen'); },
    performOCR: async () => { throw new Error('Pasted reading must not request OCR'); },
  });
  const samplePixels = fs.readFileSync(path.join(__dirname, '../src/shared/reading-setup.png'));
  const channels = ['window:hide', 'reading:show-latest', 'clipboard:read', 'settings:get', 'shortcut:status-get', 'app:renderer-recovery-status-get', 'window:set-mode',
    'app:session-risk-update', 'terms:get', 'clipboard:pending-status', 'app:quit-listener-ready',
    'app:settings-listener-ready', 'capture:listener-ready', 'app:settings-request-handled',
    'reading:open-text', 'reading:open-image', 'reading:library-open', 'reading:references-open', 'screenshot:capture', 'llm:process',
    'reader:local-pack', 'support:diagnostics-get', 'settings:set', 'provider:connection-test', 'app:quit-decision', 'llm:cancel'];
  for (const channel of channels) ipcMain.handle(channel, (_event, value, settingValue) => {
    invocations.push(channel);
    if (channel === 'window:hide') { main.hide(); return true; }
    if (channel === 'reading:show-latest') return navigation.back();
    if (channel === 'capture:listener-ready') navigation.publish();
    if (channel === 'llm:cancel') return false; // No workspace task in this fixture.
    if (channel === 'clipboard:read') {
      if (copiedText) return { text: copiedText };
      assert.equal(value?.image, true);
      return { text: '', previewPng: samplePixels };
    }
    if (channel === 'app:session-risk-update') { lastQuitRisk = value.hasRisk; return true; }
    if (channel === 'app:quit-decision') { quitDecisions.push(value); return { status: 'preview-confirmed' }; }
    if (channel === 'reader:local-pack') {
      readerActions.push(value);
      if (value === 'install') settings.hasLocalReader = true;
      return { status: settings.hasLocalReader ? 'installed' : 'missing' };
    }
    if (channel === 'support:diagnostics-get') return createSupportDiagnostics({
      settings, platform: windowsUi ? 'win32' : 'darwin', appVersion: '1.0.0',
      screenRecordingStatus: windowsUi ? 'granted' : 'denied',
    });
    if (channel === 'settings:get') return { ...settings };
    if (channel === 'settings:set') {
      settings[value] = settingValue;
      return { status: 'saved', key: value, customEndpointApiKeyCleared: false };
    }
    if (channel === 'provider:connection-test') return testProviderReadiness({ ...settings }, {
      testProviderConnection: async () => ({ status: 'connected', code: 'ok' }),
      requireImage: true,
      readScreenshot: async ({ image, settingsSnapshot }) => {
        providerCalls += 1;
        assert.match(image, /^data:image\/png;base64,/);
        assert.equal(settingsSnapshot.activeModel, settings.activeModel);
        if (rejectSetupTrial) throw new Error('reading-invalid-output');
        return { text: require('../src/shared/reading-setup.mjs').READING_SETUP_SOURCE,
          translation: String.raw`矩阵 $A$ 的特征向量是满足 $Av = \lambda v$ 的非零向量 $v$。例如 $Av = 2v$ 对应特征值 $2$。`,
          terms: [], references: [], uncertain: [] };
      },
      processReadingText: rejectSetupTrial
        ? async () => { throw new Error('reading-invalid-output'); } : provider,
    });
    if (channel === 'shortcut:status-get' && shortcutConflict) return {
      screenshot: { accelerator: 'Alt+Shift+S', registered: false, reason: 'conflict' },
      clipboard: { accelerator: 'Alt+C', registered: false, reason: 'conflict' },
    };
    if (channel === 'shortcut:status-get') return { allRegistered: true,
      screenshot: { accelerator: 'Alt+Shift+S', registered: true }, clipboard: { accelerator: 'Alt+C', registered: true } };
    if (channel === 'app:renderer-recovery-status-get') return { recovered: false, clipboardResidueRisk: null };
    if (channel === 'terms:get') return [];
    if (channel === 'reading:open-image') {
      assert.equal(value.destination.backend, settings.activeBackend);
      assert.equal(value.destination.model, settings.activeModel);
      assert.ok(value.image.startsWith('data:image/png;base64,'));
      deliveredImage = value.image;
      return { success: true, pinned: true };
    }
    if (channel === 'reading:open-text') {
      if (rejectTextHandoff) return { success: false, errorCode: 'reading-busy' };
      const result = pins.openText(value);
      // The card and home are separate renderers. A fast card can finish
      // before home receives the opening acknowledgement. Force that order.
      return new Promise(resolve => { acknowledgeText = () => { acknowledgeText = null; resolve(result); }; });
    }
    if (channel === 'reading:library-open') { library.open(); return true; }
    if (channel === 'reading:references-open') return pins.openReferences();
    if (channel === 'screenshot:capture') {
      initialModes.push(value);
      screenRequests += 1;
      if (heldSelection) { main.hide(); return heldSelection.promise; }
      if (failNextSelection) {
        failNextSelection = false;
        return { success: false, error: 'busy' };
      }
      return { success: false, cancelled: true };
    }
    if (channel === 'llm:process') throw new Error('Reading home must open a reading card');
    return { status: 'recorded' };
  });
  const preload = path.join(work, 'preload.js');
  fs.writeFileSync(preload, fs.readFileSync(path.join(__dirname, '../preload.js'), 'utf8')
    .replace('platform: process.platform,', `platform: '${windowsUi ? 'win32' : 'darwin'}',`));
  main = new BrowserWindow({ width: 520, height: 680, frame: false, show: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  navigation = require('../src/main/reading-home').connectReadingHome({
    home: main, getReaders: () => pins, show: () => { main.show(); main.focus(); }, hide: () => main.hide(),
  });
  main.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/u.test(details.url) }));
  const entry = before
    ? path.join(os.homedir(), 'Applications/Slipstream 阅读预览.app/Contents/Resources/app.asar/dist/renderer/index.html')
    : path.join(__dirname, '../dist/renderer/index.html');
  await main.loadFile(entry);
  await until(() => js('Boolean(document.querySelector(".capture-card"))'), 'reading home');
  await showHome();
  if (before) {
    await shot(main, '01-reading-home-before.png');
    library.dispose(); pins.dispose(); main.destroy(); cleanupWork(); app.exit(0); return;
  }
  assert.equal(await js('document.querySelector("h1 .capture-action-name strong").innerText'), '截图阅读');
  assert.equal(await js('document.querySelector(".reading-return")'), null);
  assert.equal(navigation.back(), false);
  assert(main.isVisible(), 'an expired destination must not hide the home');
  if (windowsUi) {
    assert.equal(await js('document.querySelector(".reading-capture-primary") === null'), false);
    assert(await js('document.body.textContent.includes("支持图片的服务")'));
    assert(await js('document.body.textContent.includes("Alt+C")'));
    assert.equal(await js('document.querySelector(".capture-permission-note") === null'), true);
  } else {
    assert(await js('document.querySelector(".reading-capture-primary").getBoundingClientRect().bottom < document.querySelector("textarea").getBoundingClientRect().top'));
  }
  await shot(main, '02-reading-home.png');
  assert.match(await js('document.querySelector(".reading-capture-primary .capture-intro").innerText'), /看中文[\s\S]*选中.*问/u);
  const help = async selector => {
    await js(`document.querySelector('${selector} .help-tip__trigger').focus()`);
    const tip = '[role=tooltip]:not([hidden])';
    await until(() => js(`Boolean(document.querySelector('${tip}')?.getClientRects().length)`), selector);
    const copy = await js(`document.querySelector('${tip}').innerText`);
    await js('document.activeElement.blur()');
    return copy;
  };
  const captureHelp = await help('.reading-capture-entry');
  assert.match(captureHelp, /拖出.*松开看中文.*Esc 取消/u);
  if (!windowsUi) {
    assert.match(captureHelp, /首次截图需要屏幕录制权限/u);
    assert.match(captureHelp, /粘贴.*无需授权屏幕录制/u);
  }
  assert.match(await help('.capture-sample'), /开始阅读.*才会处理/u);
  assert.equal(screenRequests, 0);
  assert.equal(providerCalls, 0);
  await js('document.querySelector(".capture-sample > button").click()');
  const initialCaret = () => js(`(() => {
    const t = document.querySelector('textarea');
    return [document.activeElement === t, t.selectionStart, t.selectionEnd, t.scrollTop];
  })()`);
  assert.deepEqual(await initialCaret(), [true, 0, 0, 0], 'sample ready to read from first line on commit');
  assert.match(await js('document.querySelector("textarea").value'), /eigenvector/);
  const loadedNotice = await js('document.querySelector(".capture-sample-loaded[role=status]").innerText');
  assert.match(loadedNotice, /载入.*示例|示例.*载入/u);
  assert(loadedNotice.includes('开始阅读'), 'state the separate action that will send the sample');
  assert.equal(providerCalls, 0, 'loading an example must not request a model');
  assert.equal(pins.openText('').success, false);
  assert.equal(pins.openText('x'.repeat(10001)).success, false);
  rejectTextHandoff = true;
  const submitKey = flags => js(`(() => {
    const field = document.getElementById('reading-input');
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true,
      ${windowsUi ? 'ctrlKey' : 'metaKey'}: true, ...${JSON.stringify(flags)} });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
  assert.equal(await submitKey({ isComposing: true }), false, 'let the input method accept the candidate');
  assert.equal(await submitKey({ keyCode: 229 }), false, 'let the input method finish composition');
  assert.equal(await submitKey({ repeat: true }), true, 'holding the shortcut cannot submit the next draft');
  assert.equal(invocations.includes('reading:open-text'), false);
  assert.equal(await submitKey({}), true);
  await until(() => js('Boolean(document.querySelector("#processing-error-card"))'), 'handoff failure');
  assert.equal(invocations.filter(channel => channel === 'reading:open-text').length, 1);
  assert.match(await js('document.querySelector("textarea").value'), /eigenvector/, 'failed handoff retains the source');
  assert.equal(providerCalls, 0);
  rejectTextHandoff = false;
  await js('document.querySelector(".process-button").click()');
  await until(() => BrowserWindow.getAllWindows().length === 2, 'reading card');
  const pin = BrowserWindow.getAllWindows().find(window => window !== main);
  await until(async () => (await stateOf(pin)).phase === 'done', 'translated paragraphs');
  assert.equal(screenRequests, 0, 'pasted reading must not request screen permission or capture');
  assert.equal(invocations.includes('llm:process'), false);
  assert.equal(await pin.webContents.executeJavaScript('document.getElementById("tab-image").hidden'), true);
  await pin.webContents.executeJavaScript('document.getElementById("tab-translation").dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }))');
  assert.equal(await pin.webContents.executeJavaScript('document.activeElement.id'), 'tab-parallel');
  await pin.webContents.executeJavaScript('document.getElementById("tab-translation").click()');
  const isOpening = () => js('document.querySelector(".process-button").getAttribute("aria-busy") === "true"');
  const hasSettled = () => js('document.querySelector(".process-button").getAttribute("aria-busy") === "false"');
  await until(isOpening, 'home waits for the open card');
  assert.match(await js('document.querySelector("textarea").value'), /eigenvector/, 'keep source until acceptance');
  acknowledgeText();
  await until(hasSettled, 'home received the opening acknowledgement');
  assert.equal(await js('document.querySelector("textarea").value'), '', 'accepted text transfers into the independent card');
  const callsBeforeSwitch = providerCalls;
  const nativeSize = pin.getSize();
  pin.setSize(280, 335);
  await until(() => pin.webContents.executeJavaScript('innerWidth <= 282'), 'minimum reader width');
  assert(await pin.webContents.executeJavaScript(`(() => {
    const close = document.getElementById('close').getBoundingClientRect();
    return close.width > 0 && close.right <= innerWidth;
  })()`), 'the close button stays entirely within the smallest window');
  pin.webContents.setZoomFactor(2);
  const cardJs = code => pin.webContents.executeJavaScript(code);
  const shortcut = process.platform === 'darwin' ? '⌘1' : 'Ctrl+1';
  assert((await cardJs('document.querySelector("#read-another").title')).endsWith(shortcut),
    'reader tooltip must name the local menu shortcut');
  await until(() => cardJs('innerWidth <= 142'), 'narrow reader at 200%');
  // The viewport changes before the media query listener. Assert on the
  // first frame a reader can see after the new dimensions take effect.
  await cardJs('new Promise(resolve => requestAnimationFrame(() => resolve(true)))');
  assert(await cardJs('Boolean(document.querySelector("#more-readers")?.offsetWidth)'), 'compact card keeps navigation');
  await cardJs('document.querySelector("#more-readers").click()');
  await until(() => cardJs('Boolean(document.querySelector("#read-another").offsetWidth)'), 'more reading actions');
  for (const type of ['keyDown', 'keyUp']) pin.webContents.sendInputEvent({ type, keyCode: 'Escape' });
  await until(() => cardJs('!document.querySelector("#read-another").offsetWidth'), 'Escape closes only the menu');
  pin.webContents.setZoomFactor(1);
  pin.setSize(...nativeSize);
  await until(() => cardJs('Boolean(document.querySelector("#read-another").offsetWidth)'), 'regular title bar');
  const visitHome = async () => {
    await pin.webContents.executeJavaScript('document.querySelector("#read-another").click()');
    await until(() => main.isVisible(), 'reading home from card');
    await until(() => js('document.activeElement === document.querySelector("textarea") && Boolean(document.querySelector(".reading-return"))'), 'focus restored for typing');
    assert(!pin.isAlwaysOnTop(), 'a floating reader must yield to the home');
  };
  const returnToCard = async () => {
    await js('document.querySelector(".reading-return").click()');
    await until(() => !main.isVisible() && pin.isVisible(), 'return to previous reader');
  };
  await visitHome();
  copiedText = 'An eigenvector is a nonzero vector.\nRead on for one example.';
  await js('document.querySelector(".capture-methods button").click()');
  await until(() => js('Boolean(document.querySelector("textarea").value)'), 'isolated clipboard text');
  assert.deepEqual(await initialCaret(), [true, 0, 0, 0], 'copied text starts at the first line');
  assert.equal(await js('document.querySelector("textarea").value'), copiedText);
  copiedText = '';
  await js('document.querySelector("textarea").setSelectionRange(3, 14, "backward")');
  await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  await returnToCard();
  assert(pin.isAlwaysOnTop(), 'return restores a temporarily lowered pin');
  await pin.webContents.executeJavaScript('window.readingPin.act("toggle-top")');
  await visitHome();
  assert.match(await js('document.querySelector("textarea").value'), /eigenvector/);
  assert.deepEqual(await js('((t) => [t.selectionStart, t.selectionEnd, t.selectionDirection])(document.querySelector("textarea"))'), [3, 14, 'backward']);
  await returnToCard();
  assert(!pin.isAlwaysOnTop(), 'return respects a manual unpin');
  assert.equal(providerCalls, callsBeforeSwitch, 'navigation must not replay a translation');
  await js('document.querySelector(".capture-input__clear").click()');
  await pin.webContents.executeJavaScript('document.querySelector(".term-chip").click()');
  await until(async () => (await stateOf(pin)).lookupStatus === 'done', 'contextual term explanation');
  assert(await pin.webContents.executeJavaScript('Boolean(document.querySelector("#reading-content .katex"))'), 'the reading card renders mathematical notation');
  assert(await pin.webContents.executeJavaScript('Boolean(document.querySelector("#lookup-note .katex"))'), 'the concept explanation renders mathematical notation');
  assert(await pin.webContents.executeJavaScript('document.getElementById("save-term").getBoundingClientRect().bottom <= document.querySelector("footer").getBoundingClientRect().top'), 'save stays visible in a compact reading card');
  pin.setSize(460, 660);
  await shot(pin, '03-reading-concept.png');
  await pin.webContents.executeJavaScript('document.getElementById("save-term").click()');
  await until(async () => (await stateOf(pin)).saveStatus === 'saved', 'explicit card save');
  pins.clear(); await showHome();
  await until(() => js('!document.querySelector(".reading-return")'), 'last reader closes');
  await js(`document.querySelector('[aria-label="打开本地术语卡片盒"]').click()`);
  await until(() => BrowserWindow.getAllWindows().length === 2, 'local card box');
  const box = BrowserWindow.getAllWindows().find(window => window !== main);
  await until(() => box.webContents.executeJavaScript('document.body.textContent.includes("eigenvector")'), 'saved card visible');
  await shot(box, '04-reading-card-box.png');
  assert.equal((await store.list()).cards.length, 1);
  library.dispose();
  await js(`document.querySelector('[aria-label="打开按论文保留的本文速查"]').click()`);
  await until(() => BrowserWindow.getAllWindows().length === 2, 'paper references from home');
  const references = BrowserWindow.getAllWindows().find(window => window !== main);
  await until(() => references.webContents.executeJavaScript('!document.getElementById("reference-content").hidden'), 'reference window rendered');
  references.close();
  main.setSize(400, 400); main.webContents.setZoomFactor(2);
  await pause(200);
  assert(await js('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1'), 'home must reflow at 200%');
  await shot(main, '05-reading-home-200.png');
  main.webContents.setZoomFactor(1); main.setSize(820, 720);
  await js('document.querySelector(".capture-sample > button").click()');
  await js('document.querySelector(".process-button").click()');
  await until(() => acknowledgeText && isOpening(), 'second handoff in progress');
  await showHome();
  await js(`(() => {
    const textarea = document.querySelector("textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(textarea, "A different draft.");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  })()`);
  acknowledgeText();
  await until(hasSettled, 'second handoff acknowledged');
  assert.equal(await js('document.querySelector("textarea").value'), 'A different draft.',
    'a late acknowledgement must not erase newer text');
  await js('document.querySelector(".capture-input__clear").click()');
  await until(() => js('document.querySelector("textarea").value === ""'), 'clear test draft before fresh setup');
  pins.clear();
  Object.assign(settings, { setupMode: 'unconfigured', activeBackend: 'free_translate', activeModel: 'google-translate' });
  await main.loadFile(entry);
  await until(() => js('Boolean(document.querySelector("#setup-title"))'), 'first use');
  await shot(main, '06-reading-setup.png');
  assert(await js('document.body.textContent.includes("专业阅读")'));
  assert.match(await help('.setup-choice--basic'), /选词.*翻译.*概念解释.*配置模型/u,
    'the basic mode tooltip distinguishes translation from model explanations');
  const verifyChoices = async installed => {
    const choice = await js('document.querySelector(".setup-choice--recommended").innerText');
    assert(choice.includes('API Key') && choice.includes('按用量收费'), 'online costs must be disclosed before selecting');
    assert(choice.includes(installed ? '已装好本机阅读包' : settings.localReaderSupported ? '3 GB' : 'Ollama'), 'state local prerequisites');
    const privacy = await js('document.querySelector(".setup-privacy").innerText');
    assert(privacy.includes('Google') && privacy.includes('MyMemory'), 'name both possible translation services');
  };
  await verifyChoices(false);
  assert(await js(`(() => {
    const artwork = document.querySelector('.setup-walkthrough .capture-example');
    const fills = Array.from(artwork.querySelectorAll('defs [id]'));
    return fills.length > 0 && fills.every(fill => document.getElementById(fill.id) === fill);
  })()`), 'the walkthrough renders its own paper and grid even when the reader is mounted');
  if (windowsUi) {
    assert(await js('document.body.textContent.includes("支持图片的服务")'));
  }
  await js(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('配置阅读服务')).click()`);
  await until(() => js('Boolean(document.querySelector(".settings-panel"))'), 'reading setup settings');
  if (!windowsUi) {
    settings.localReaderSupported = true;
    settings.hasLocalReader = false;
    await main.loadFile(entry);
    await until(() => js('Boolean(document.querySelector(".setup-primary:not(:disabled)"))'), 'reader supported');
    await verifyChoices(false);
    await js('document.querySelector(".setup-primary").click()');
    await until(() => js('Boolean(document.querySelector(".analysis-location-options"))'), 'reading setup on this Mac');
    await js(`Array.from(document.querySelectorAll('[role="radio"]')).find(b => b.textContent.includes('使用这台 Mac 上的模型')).click()`);
    await until(async () => readerActions.includes('status') &&
      await js('Boolean(document.querySelector(".provider-connection-test-button:not(:disabled)"))'), 'download offered');
    const pack = await js('document.querySelector(".provider-connection-card").innerText');
    for (const label of ['Hugging Face', 'GitHub', '3 GB', '下载本机阅读包']) {
      assert(pack.includes(label), 'show before download: ' + label);
    }
    assert(readerActions.every(action => action === 'status'));
    const beforeInstall = providerCalls;
    await js('document.querySelector(".provider-connection-test-button").click()');
    await until(() => js('document.querySelector(".provider-connection-test-button:not(:disabled)")?.innerText === "开始本机试读"'), 'local trial ready');
    assert.equal(readerActions.filter(action => action === 'install').length, 1);
    assert.equal(providerCalls, beforeInstall, 'install does not start a trial');
    assert.equal(settings.activeBackend, 'on_device');
    const testBottom = await js('document.querySelector(".provider-connection-test-button").getBoundingClientRect().bottom');
    assert(testBottom <= await js('innerHeight'), 'installed local reader trial is visible without scrolling');
    assert.equal(await js('Boolean(document.querySelector("#provider-connection-input"))'), false);
    assert.equal(settings.setupMode, 'unconfigured');
    await main.loadFile(entry);
    await until(() => js('Boolean(document.querySelector(".setup-primary:not(:disabled)"))'), 'installed reader');
    await verifyChoices(true);
    await js('document.querySelector(".setup-primary").click()');
    await until(() => js('Boolean(document.querySelector(".analysis-location-options"))'), 'reopen after install');
  }
  await js(`Array.from(document.querySelectorAll('[role="radio"]')).find(b => b.textContent.includes('使用在线服务')).click()`);
  await until(() => js(`Boolean(Array.from(document.querySelectorAll('[role="radio"]')).find(b => b.textContent.includes('DeepSeek')))`), 'provider choices');
  await js(`Array.from(document.querySelectorAll('[role="radio"]')).find(b => b.textContent.includes('DeepSeek')).click()`);
  await until(() => js('document.querySelector(".provider-connection-test-button")?.disabled === false'), 'saved provider ready');
  await js('document.querySelector(".provider-connection-test-button").click()');
  await until(() => js('Boolean(document.querySelector(".reading-setup-sample"))'), 'actual reading result through main IPC and renderer');
  assert.equal(settings.setupMode, 'unconfigured', 'a completed trial must wait for explicit activation');
  assert(await js('document.querySelector(".reading-setup-sample").textContent.includes("特征向量是被矩阵作用后等于自身某个标量倍数的非零向量")'));
  assert(await js('Boolean(document.querySelector(".reading-setup-sample .katex"))'), 'the actual setup result renders mathematics');
  assert.equal(await js('Boolean(document.querySelector("#custom-prompt-input, .verification-policy"))'), false, 'reading settings omit unused legacy analysis controls');
  assert(await js('Boolean(document.querySelector("#clipboard-monitoring-description"))'), 'reading settings retain clipboard privacy controls');
  await shot(main, '07-reading-setup-result.png');

  rejectSetupTrial = true;
  await js('document.querySelector(".provider-connection-test-button").click()');
  await until(() => js('document.querySelector(".provider-connection-result")?.dataset.status === "failed"'), 'failed reading trial');
  assert.equal(await js('Boolean(document.querySelector(".reading-setup-sample"))'), false, 'a failed retry must remove the previous model result');
  assert.equal(await js('document.querySelector(".full-analysis-enable-button").disabled'), true);
  rejectSetupTrial = false;
  await js(`Array.from(document.querySelectorAll('button')).find(b => b.textContent === '重新试读').click()`);
  await until(() => js('Boolean(document.querySelector(".reading-setup-sample"))'), 'recovered reading trial');

  main.setSize(400, 400); main.webContents.setZoomFactor(2);
  await until(() => js('innerWidth <= 200 && innerHeight <= 200'), 'trial at 200%');
  const trialViewport = await js(`(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { clientWidth, scrollWidth } = document.documentElement;
    const overflow = Array.from(document.querySelectorAll('body *'))
      .filter(el => el.getBoundingClientRect().right > clientWidth + 1)
      .map(el => [el.localName, el.classList[0], Math.round(el.getBoundingClientRect().right)]).slice(0, 14);
    return { clientWidth, scrollWidth, overflow };
  })()`);
  assert(trialViewport.scrollWidth <= trialViewport.clientWidth + 1,
    'trial results must reflow at 200%: ' + JSON.stringify(trialViewport));
  assert(await js('Array.from(document.querySelectorAll(".reading-setup-sample")).every(e => e.scrollWidth <= e.clientWidth + 1)'));
  main.webContents.setZoomFactor(1); main.setSize(820, 720);
  const callsBeforeActivation = providerCalls;
  assert.equal(await js('document.querySelector(".full-analysis-enable-button").disabled'), false);
  await js('document.querySelector(".full-analysis-enable-button").click()');
  await until(async () => settings.setupMode === 'full'
    && await js('!document.querySelector(".settings-panel") && Boolean(document.querySelector(".capture-card"))'),
  'activation settings persisted and reading home visible');
  assert.equal(settings.setupMode, 'full');
  assert.equal(settings.screenshotReadingMode, 'image',
    'only the image-tested macOS trial enables image reading');
  assert.equal(providerCalls, callsBeforeActivation, 'activation must not submit a user excerpt or start another trial');
  await checkSettingsNavigation();
  // A saved, image-enabled profile must reopen a usable home, even before
  // any new capture. Pasting opens a local preview and has no side effects.
  shortcutConflict = true;
  await main.loadFile(entry);
  await until(() => js('Boolean(document.querySelector(".choose-reading-image"))'), 'image-enabled home re-entry');
  await until(() => js('document.body.innerText.includes("快捷键")'), 'shortcut notice');
  assert.equal(await js('Boolean(document.querySelector(".reading-capture-primary kbd"))'), false,
    'do not advertise an unregistered screenshot shortcut');
  assert(!await js('document.querySelector(".capture-methods").innerText.includes("+C")'),
    'do not advertise an unregistered clipboard shortcut');
  await showHome();
  const previewReady = () => js('Boolean(document.querySelector(".image-review[open] .image-confirm:not(:disabled)"))');
  main.webContents.send('clipboard:text-changed', { source: 'shortcut', text: '', previewPng: samplePixels });
  await until(previewReady, 'shortcut previews copied pixels locally');
  assert(!invocations.includes('reading:open-image'));
  await js('document.querySelector(".image-dismiss").click()');
  await js('document.querySelector(".capture-methods button").click()');
  await until(previewReady, 'manual read previews copied pixels locally');
  assert(!invocations.includes('reading:open-image'));
  await js('document.querySelector(".image-dismiss").click()');
  const pasteImage = () => js(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 90;
    canvas.getContext('2d').fillText('A short example', 20, 45);
    const file = new File([await new Promise(r => canvas.toBlob(r))], 'cropped.png', { type: 'image/png' });
    const clipboardData = new DataTransfer();
    clipboardData.items.add(file);
    document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  })()`);
  await pasteImage();
  await until(() => js('Boolean(document.querySelector(".image-review[open] .image-confirm:not(:disabled)"))'), 'paste preview');
  assert(!invocations.includes('reading:open-image'));
  const point = await js(`(() => { const r = document.querySelector('.image-surface canvas').getBoundingClientRect();
    return { x: Math.round(r.left + 20), y: Math.round(r.top + 20) }; })()`);
  main.focus();
  for (const type of ['mouseDown', 'mouseUp']) {
    main.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
  await until(() => js('Boolean(document.querySelector(".image-review [role=alert]"))'), 'tiny crop warning');
  assert(await js('document.querySelector(".image-confirm").disabled'), 'a missed drag cannot silently send all pixels');
  await js('document.querySelector(".image-confirm").click()');
  assert(!invocations.includes('reading:open-image'));
  await js('document.querySelector(".image-region button").click()');
  assert.equal(await js('document.querySelector(".image-confirm").disabled'), false);
  await js('document.querySelector(".image-region button").click()');
  await until(() => js('document.activeElement.matches(".image-crop")'), 'focus keyboard selection');
  const position = () => js('document.getElementById("image-position").textContent.trim()');
  const edit = key => js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: '
    + JSON.stringify(key) + ', bubbles: true, cancelable: true }))');
  await until(async () => (await position()).includes('宽 180，高 45'), 'announce dimensions');
  await edit('ArrowLeft');
  await until(async () => (await position()).includes('距左 59'), 'move one original pixel');
  await edit(' ');
  await edit('ArrowRight');
  await until(async () => (await position()).includes('宽 179'), 'adjust one edge');
  await js('document.querySelector(".image-dismiss").click()');
  assert(!invocations.includes('reading:open-image'));
  await pasteImage();
  await until(() => js('Boolean(document.querySelector(".image-confirm:not(:disabled)"))'), 'paste again');
  await checkZoomedCrop();
  await pasteImage();
  await until(previewReady, 'preview whole image');
  await js('document.querySelector(".image-confirm").click()');
  await until(() => js('!document.querySelector(".image-review")'), 'submit image');
  assert.equal(invocations.filter(x => x === 'reading:open-image').length, 2);
  assert.deepEqual(nativeImage.createFromDataURL(deliveredImage).getSize(), { width: 300, height: 90 });
  assert.equal(screenRequests, 0, 'pasted images do not need screen permission');
  await until(() => lastQuitRisk === false, 'settled reading home');
  await showHome();
  main.hide();
  await until(() => js('document.visibilityState === "hidden"'), 'no animated frames');
  // A reader can invoke the button just as another window covers the home.
  // The fake IPC handler never requests a system permission or reads pixels.
  const began = Date.now();
  await js('document.querySelector(".reading-capture-primary").click()');
  while (screenRequests === 0 && Date.now() - began < 2200) await pause(25);
  assert.equal(screenRequests, 1, 'a hidden window must not wait for a paint to start the selector');
  await until(() => js('Boolean(document.querySelector(".reading-capture-primary"))'), 'return after capture cancelled');
  assert.equal(main.isVisible(), false, 'cancel must not unhide an already hidden window');
  console.log('Hidden capture reached the native handler in', Date.now() - began, 'ms');
  await showHome();
  await until(() => js('document.activeElement === document.querySelector("textarea")'), 'ready to paste after cancelled capture');
  await js('document.querySelector(".reading-capture-primary").focus(); document.activeElement.click()');
  await until(() => screenRequests === 2, 'keyboard capture request');
  await until(() => js('document.activeElement === document.querySelector("textarea")'), 'return typing focus after permission recovery');
  assert.deepEqual(initialModes, ['regular', 'regular']);
  assert.equal(await js('document.querySelectorAll(".ink-entries button").length'), 0, 'no handwriting shortcut for an online service');
  if (!windowsUi) {
    Object.assign(settings, { activeBackend: 'on_device', activeModel: 'Qwen3-VL-4B-Instruct',
      hasLocalReader: true, localReaderSupported: true, hasHandwriting: true, hasFormulaInk: true, hasUniMumer: true });
    shortcutConflict = false;
    await main.loadFile(entry);
    await until(() => js('document.querySelectorAll(".ink-entries button").length === 2'), 'handwriting from the home screen');
    await showHome();
    await checkFirstDraftChoice();
    const write = text => js(`(() => {
      const input = document.getElementById('reading-input');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await write('The measurements are recorded in order. '.repeat(20));
    await js("const field = document.getElementById('reading-input'); field.setSelectionRange(395, 409, 'backward'); field.scrollTop = 190");
    const mark = () => js("((t) => [t.value, t.selectionStart, t.selectionEnd, t.selectionDirection, t.scrollTop])(document.getElementById('reading-input'))");
    const start = await mark();
    assert(start[4] > 0, 'the draft scrolls');
    for (const [i, name] of ['ink-formula', 'ink-note', 'reading-capture-primary'].entries()) {
      await js(`document.querySelector('.${name}').click()`);
      await until(async () => screenRequests === i + 3 && await js('document.activeElement.id === "reading-input"'), 'return to draft after ' + name);
      // A pending return from Settings used to focus its trigger one frame
      // after the cancelled selector had already focused the draft.
      assert(await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() =>
        resolve(document.activeElement.id === "reading-input"))))`), 'typing focus stays on the draft after ' + name);
      assert.deepEqual(await mark(), start);
    }
    assert.deepEqual(initialModes.slice(2), ['formula', 'note', 'regular']);
    failNextSelection = true;
    await js("document.querySelector('.ink-note').click()");
    await until(() => js('Boolean(document.querySelector(".error-card__actions"))'), 'selection error');
    const actions = await js('Array.from(document.querySelectorAll(".error-card__actions button"), b => b.innerText.trim())');
    assert.deepEqual(actions, ['重新框选手写图文'], 'never offer to process the unrelated draft as a retry');
    await js("document.querySelector('.error-card__actions button').click()");
    await until(async () => screenRequests === 7 && await js('document.activeElement.id === "reading-input"'), 'card retry settled');
    assert.deepEqual(initialModes.slice(-2), ['note', 'note']);
    assert.deepEqual(await mark(), start);
    // Return to the home to type while the other card is still recognising.
    // Its late acknowledgement must not send this window away a second time.
    const before = invocations.filter(name => name === 'window:hide').length;
    heldSelection = Promise.withResolvers();
    await js("document.querySelector('.ink-formula').click()");
    await until(() => screenRequests === 8 && !main.isVisible(), 'handoff for a slow card');
    await showHome();
    heldSelection.resolve({ success: true, pinned: true });
    heldSelection = null;
    await until(() => js("!!document.getElementById('reading-input')"), 'return to home during recognition');
    assert.equal(await js("document.visibilityState"), 'visible', 'late capture acknowledgement');
    assert.equal(invocations.filter(name => name === 'window:hide').length, before);
    assert.deepEqual(await mark(), start);
    await write('');
    await until(() => lastQuitRisk === false, 'draft cleared');
  }
  assert.equal(pins.openText('Correlation does not imply causation.').success, true);
  assert.equal(main.isVisible(), false, 'reading hides the home window');
  await until(() => js('document.visibilityState === "hidden"'), 'hidden reading home visibility');
  assert.equal(await js('document.visibilityState'), 'hidden');
  const quitRequest = { requestId: 'hidden-reading-home-quit' };
  const quitStarted = Date.now();
  main.webContents.send('app:quit-requested', quitRequest);
  main.webContents.send('app:quit-requested', quitRequest);
  await until(() => quitDecisions.length > 0, 'quit decision while the reading home is hidden');
  assert.deepEqual(quitDecisions, [{ ...quitRequest, confirmed: true }], 'repeated native quit requests settle once');
  assert.equal(main.isVisible(), false, 'safe reading quit must not flash the home window');
  console.log(`Hidden reading home settled quit in ${Date.now() - quitStarted} ms without a paint or showing the window.`);
  console.log('Reading home passed: platform-specific capture entry, explicit sample loading, text to independent reading card, no screen permission for text, contextual lookup, local save and correct card-box entry, first use and 200% reflow. Model responses are illustrative fixtures; all state is temporary.');
  pins.dispose(); main.destroy(); cleanupWork(); app.exit(0);
}).catch(error => { console.error(error); library?.dispose(); pins?.dispose(); cleanupWork(); app.exit(1); });
app.on('window-all-closed', () => {});
