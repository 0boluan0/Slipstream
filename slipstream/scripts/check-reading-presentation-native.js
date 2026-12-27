'use strict';
// Isolated real Electron renderer checks. Never reads the user's screen or calls a provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, nativeTheme } = require('electron');
const before = process.argv.includes('--before');
const inspect = process.argv.includes('--inspect');
const offscreen = !inspect && !process.argv.includes('--onscreen');
const outputIndex = process.argv.indexOf('--output');
const output = outputIndex < 0 ? null : path.resolve(process.argv[outputIndex + 1]);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-presentation-'));
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
const settings = { setupMode: 'full', activeBackend: 'deepseek', activeModel: 'deepseek-v4-flash',
  hasDeepseekApiKey: true, languageHint: 'en', clipboardMonitoring: false,
  macSelectionAvailable: process.platform === 'darwin', screenshotReadingMode: 'image',
  privacyNoticeSeen: true, screenshotShortcut: 'Alt+Shift+S', clipboardShortcut: 'Alt+C',
  resultOrder: 'translation-first', runtimeStatus: { trayAvailable: true } };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let win;
async function js(code) {
  try {
    return await win.webContents.executeJavaScript(code);
  } catch (error) {
    throw new Error(`Presentation probe failed: ${code.trim().slice(0, 180)}`, { cause: error });
  }
}
async function until(code, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await js(code)) return; await pause(40); }
  const focused = await js('document.hasFocus()');
  const active = await js(`Array.from(document.querySelectorAll('.help-tip__trigger')).map(t => ({
    name: t.getAttribute('aria-label'), focus: document.activeElement === t, hover: t.matches(':hover'),
    open: t.hasAttribute('aria-describedby') }))`);
  throw new Error(`Timed out: ${label}, focused=${focused} ${JSON.stringify(active)}`);
}
async function paint() {
  await js('document.fonts.ready');
  await js('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
}
async function checkHostResize(theme) {
  // Model the host shrinking before viewport units have been recomputed.
  // The reader must follow the space allocated to it on the very first layout.
  const bounds = await js(`(() => {
    const host = document.getElementById('root');
    const surface = document.querySelector('.app-root');
    const previous = host.style.cssText;
    try {
      host.style.width = '400px';
      host.style.height = '520px';
      return { host: [host.clientWidth, host.clientHeight],
        surface: [surface.offsetWidth, surface.offsetHeight] };
    } finally { host.style.cssText = previous; }
  })()`);
  assert.deepEqual(bounds.host, [400, 520]);
  assert.deepEqual(bounds.surface, bounds.host, `${theme} reader must fit its host immediately`);
}
async function checkViewport(width, height, zoom, label) {
  win.setSize(width, height);
  win.webContents.setZoomFactor(zoom);
  // Native resize and Chromium zoom are independent. Two animation
  // frames can still belong to the previous viewport on an offscreen
  // compositor. Wait only for the requested dimensions, never for fit.
  await until(`innerWidth === ${width / zoom} && innerHeight === ${height / zoom}`,
    `${label} viewport at ${width}/${zoom}`);
  await paint();
  const viewport = await js(`(() => {
    const { clientWidth, scrollWidth } = document.documentElement;
    const outside = [...document.querySelectorAll('body *')]
      .filter(e => e.getBoundingClientRect().right > innerWidth + 1)
      .map(e => [e.localName, e.classList[0], Math.round(e.getBoundingClientRect().right)]).slice(0, 10);
    return { width: innerWidth, height: innerHeight, clientWidth, scrollWidth, outside };
  })()`);
  assert.equal(viewport.width, width / zoom);
  assert.equal(viewport.height, height / zoom);
  assert(viewport.scrollWidth <= viewport.width + 1,
    `${label} reflow at ${width}/${zoom}: ${JSON.stringify(viewport)}`);
}
// A small reading window should take a paste and disclose its destination
// without the reader having to discover an inner scroll bar first.
async function checkReadingActions(label, zoom) {
  const clipped = await js(`(() => {
    const view = document.querySelector('.capture-view');
    const bounds = view.getBoundingClientRect();
    const actions = view.querySelectorAll(
      '.process-button, .capture-methods button, .capture-input textarea, .processing-privacy-disclosure strong'
    );
    if (actions.length < 4) return ['missing reading action'];
    return [...actions].filter(element => {
      const rect = element.getBoundingClientRect();
      return !rect.width || !rect.height || rect.left < bounds.left - 1 || rect.right > bounds.right + 1
        || (${zoom} === 1 && (rect.bottom > bounds.bottom + 1 || rect.top < bounds.top - 1));
    }).map(el => [el.className || el.localName, Math.round(el.getBoundingClientRect().bottom)]);
  })()`);
  assert.deepEqual(clipped, [], `${label} must fit the text, controls and provider`);
}
function movePointer(point) {
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
}
async function presentHome() {
  win.show();
  win.focus();
  win.webContents.focus();
  await until('document.hasFocus()', 'foreground keyboard owner');
  movePointer({ x: 10, y: 10 });
  await paint();
}
async function shot(name) {
  if (!output) return;
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG());
}
function contrast(a, b) {
  function luminance(value) {
    const channels = value.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => {
      const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function cleanup(code) { win?.destroy(); fs.rmSync(work, { recursive: true, force: true }); app.exit(code); }
if (!inspect) setTimeout(() => { console.error('Presentation check exceeded 90 seconds'); cleanup(1); }, 90000).unref();
app.whenReady().then(async () => {
  for (const channel of ['settings:get', 'shortcut:status-get', 'app:renderer-recovery-status-get',
    'window:set-mode', 'app:session-risk-update', 'terms:get', 'clipboard:pending-status',
    'app:quit-listener-ready', 'app:settings-listener-ready', 'capture:listener-ready',
    'app:settings-request-handled']) {
    ipcMain.handle(channel, () => {
      if (channel === 'settings:get') return { ...settings };
      if (channel === 'shortcut:status-get') return { allRegistered: true,
        screenshot: { accelerator: 'Alt+Shift+S', registered: true }, clipboard: { accelerator: 'Alt+C', registered: true } };
      if (channel === 'app:renderer-recovery-status-get') return { recovered: false, clipboardResidueRisk: null };
      if (channel === 'terms:get') return [];
      return { status: 'recorded' };
    });
  }
  // Use Electron's offscreen compositor in automated runs. macOS may send
  // physical cursor updates between synthetic pointer events, even without
  // deliberate motion. --onscreen and --inspect keep the interactive surface.
  win = new BrowserWindow({ width: 520, height: 680, minWidth: 400, minHeight: 400, frame: false, show: false,
    webPreferences: { offscreen, backgroundThrottling: false, preload: path.join(__dirname, '../preload.js'), sandbox: true,
      contextIsolation: true, nodeIntegration: false } });
  win.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: /^https?:/u.test(details.url) }));
  const entry = path.join(__dirname, '../dist/renderer/index.html');
  const report = [];
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    settings.setupMode = 'full';
    await win.loadFile(entry);
    await until('Boolean(document.querySelector(".reading-capture-primary"))', 'home');
    await presentHome();
    if (process.argv.includes('--expect-reduced-motion')) {
      assert(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"),
        'the reduced motion run must exercise the system preference');
    }
    const home = await js(`(() => {
      const k = getComputedStyle(document.querySelector('.reading-capture-primary kbd'));
      const header = document.querySelector('.app-header');
      return { foreground: k.color, background: k.backgroundColor,
        dragRegion: getComputedStyle(header).webkitAppRegion,
        headerHeight: header.getBoundingClientRect().height,
        helpCount: document.querySelectorAll('.help-tip__trigger').length };
    })()`);
    const ratio = contrast(home.foreground, home.background);
    report.push({ theme, ...home, shortcutContrast: Number(ratio.toFixed(2)) });
    await shot(`${theme}-home${before ? '-before' : ''}.png`);
    if (!before) {
      await checkHostResize(theme);
      assert(ratio >= 4.5, `${theme} shortcut contrast ${ratio.toFixed(2)}:1 below 4.5:1`);
      assert.equal(home.dragRegion, 'drag', 'whole home titlebar must move the window');
      assert(home.headerHeight >= 40, 'titlebar has a usable drag height');
      assert(home.helpCount >= 3, 'home secondary explanations are available on demand');
      assert.equal(await js('getComputedStyle(document.querySelector(".app-header__actions button")).webkitAppRegion'), 'no-drag');
      assert(await js('document.querySelector(".processing-privacy-disclosure").innerText.includes("DeepSeek")'), 'provider stays visible before submitting');
      assert.equal(await js('Array.from(document.querySelectorAll("[role=tooltip]")).filter(e => !e.hidden).length'), 0);
      await js('document.querySelectorAll(".help-tip__trigger")[1].focus()');
      await until('document.querySelectorAll(".help-tip__trigger")[1].hasAttribute("aria-describedby")', 'secondary keyboard tip');
      const point = await js(`(() => {
        const r = document.querySelector('.help-tip__trigger').getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`);
      movePointer(point);
      await until('document.querySelector(".help-tip__trigger").hasAttribute("aria-describedby")', 'pointer explanation');
      assert.equal(await js('document.querySelectorAll("[role=tooltip]:not([hidden])").length'), 1,
        'hovering another tip replaces the previous keyboard tip');
      await shot(`${theme}-home-help.png`);
      // The tip is a portal. Moving into it must preserve the explanation,
      // leaving the trigger and the portal must close it. Use actual hit
      // targets after layout instead of an arbitrary point in the title area.
      for (const selector of ['[role=tooltip]:not([hidden])', '.reading-capture-primary']) {
        await paint();
        const target = await js(`(() => {
          const e = document.querySelector('${selector}');
          const r = e.getBoundingClientRect();
          const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
          if (!e.contains(document.elementFromPoint(x, y))) return null;
          window.pointerReached = false;
          e.addEventListener('pointermove', () => { window.pointerReached = true; }, { once: true });
          return { x, y };
        })()`);
        assert(target, `visible pointer destination: ${selector}`);
        movePointer(target);
        await until('window.pointerReached', `mouse reached ${selector}`);
        if (selector.startsWith('[')) {
          await paint();
          assert(await js('document.querySelector(".help-tip__trigger").hasAttribute("aria-describedby")'),
            'the explanation stays open while moving into it');
        }
      }
      await until('!document.querySelector("[role=tooltip]:not([hidden])")', 'mouseleave dismissal');
      movePointer({ x: 10, y: 10 });
      await paint();
      await js('document.querySelector(".help-tip__trigger").focus()');
      await until('Boolean(document.querySelector("[role=tooltip]:not([hidden])"))', 'keyboard help');
      await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
      await until('!document.querySelector("[role=tooltip]:not([hidden])")', 'Escape dismissal');
      assert.equal(await js('document.activeElement.className'), 'help-tip__trigger', 'Escape keeps keyboard location');
      await js('document.activeElement.click()');
      await until('Boolean(document.querySelector("[role=tooltip]:not([hidden])"))', 'click help');
      await js('document.querySelector("textarea").focus()');
      await until('!document.querySelector("[role=tooltip]:not([hidden])")', 'blur dismissal');
      // A native resize can paint before the renderer receives resize/scroll.
      // Hold both notifications to measure the original placement in a smaller viewport.
      await js(`window.delayPlacement = e => e.stopImmediatePropagation();
        for (const name of ['scroll', 'resize']) addEventListener(name, window.delayPlacement, true);
        document.querySelector(".help-tip__trigger").focus()`);
      await until('Boolean(document.querySelector("[role=tooltip]:not([hidden])"))', 'help before resize');
      await paint();
      win.setSize(400, 520);
      await until('innerWidth === 400 && innerHeight === 520', 'compact viewport');
      const resized = await js(`(() => {
        const rect = document.querySelector('[role=tooltip]:not([hidden])').getBoundingClientRect();
        for (const name of ['scroll', 'resize']) removeEventListener(name, window.delayPlacement, true);
        dispatchEvent(new Event('resize'));
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: innerWidth, height: innerHeight };
      })()`);
      assert(resized.left >= 0 && resized.right <= resized.width + 1 && resized.top >= 0
        && resized.bottom <= resized.height + 1, `${theme} tooltip stays visible during resize: ${JSON.stringify(resized)}`);
      await js('document.querySelector("textarea").focus()');
      for (const [width, height, zoom] of [[520, 680, 1], [400, 400, 1], [400, 520, 1], [400, 520, 2]]) {
        await checkViewport(width, height, zoom, `${theme} home`);
        await checkReadingActions(`${theme} home at ${width}/${zoom}`, zoom);
        assert(await js(`(() => {
          const buttons = Array.from(document.querySelectorAll('.reading-library-trigger'));
          const [a, b] = buttons.map(e => e.getBoundingClientRect());
          return buttons.every(e => e.innerText.trim()) && a.right <= b.left;
        })()`), 'both library buttons stay visibly named and do not overlap');
        await js('document.querySelector(".help-tip__trigger").focus()');
        await until('Boolean(document.querySelector("[role=tooltip]:not([hidden])"))', 'keyboard help after zoom');
        await paint();
        const tip = await js(`(() => { const e = document.querySelector('[role=tooltip]:not([hidden])'); const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight }; })()`);
        assert(tip.left >= 0 && tip.top >= 0 && tip.right <= tip.width + 1 && tip.bottom <= tip.height + 1, `${theme} tooltip fits ${width}/${zoom}: ${JSON.stringify(tip)}`);
        await shot(`${theme}-home-${width}-${zoom}x.png`);
        await js('document.querySelector("textarea").focus()');
      }
    }
    win.webContents.setZoomFactor(1); win.setSize(820, 720);
    settings.setupMode = 'unconfigured';
    await win.loadFile(entry);
    await until('Boolean(document.querySelector("#setup-title"))', 'setup');
    movePointer({ x: 10, y: 10 }); await paint();
    const setup = await js(`(() => { const e = document.querySelector('.setup-window-header'); return { dragRegion: e ? getComputedStyle(e).webkitAppRegion : null }; })()`);
    report.push({ theme, setup });
    await shot(`${theme}-setup${before ? '-before' : ''}.png`);
    if (!before) {
      assert.equal(setup.dragRegion, 'drag', 'first-run has a dedicated titlebar');
      const badge = await js(`(() => {
        const label = document.querySelector('.setup-choice-badge');
        if (!label?.offsetWidth) return null;
        const style = getComputedStyle(label);
        return [style.color, style.backgroundColor];
      })()`);
      assert(badge && contrast(...badge) >= 4.5, theme + ' recommendation must be legible on its tint');
      for (const [width, height, zoom] of [[400, 520, 1], [400, 520, 2]]) {
        await checkViewport(width, height, zoom, `${theme} setup`);
        if (zoom === 1) {
          assert(await js(`['.setup-primary', '.setup-secondary'].every(selector => {
            const rect = document.querySelector(selector).getBoundingClientRect();
            const top = document.querySelector('.setup-window-header').getBoundingClientRect().bottom;
            return rect.height >= 30 && rect.top >= top && rect.bottom <= innerHeight;
          })`), `${theme}: both choices should be visible on the small first-run screen`);
        }
        await shot(`${theme}-setup-${width}-${zoom}x.png`);
      }
    }
    win.webContents.setZoomFactor(1); win.setSize(520, 680);
  }
  if (output) fs.writeFileSync(path.join(output, before ? 'before.json' : 'after.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(before ? 'Before evidence recorded; missing help/drag region and contrast failures are reported.' : 'Home/setup presentation passed in real Electron: two themes, hover/focus/click/Escape help, provider disclosure, header drag CSS, 100/200% reflow. OS drag movement is a separate native acceptance check.');
  if (inspect) {
    nativeTheme.themeSource = 'light';
    settings.setupMode = process.argv.includes('--setup') ? 'unconfigured' : 'full';
    win.webContents.setZoomFactor(1); win.setSize(520, 680);
    await win.loadFile(entry); win.show(); win.focus();
    const reportBounds = () => console.log(`Inspection bounds: ${JSON.stringify(win.getBounds())}`);
    win.on('move', reportBounds);
    win.on('resize', reportBounds);
    reportBounds();
    console.log(`Inspection ready in isolated profile ${work}; close the test window to clean up.`);
    win.once('closed', () => { win = null; cleanup(0); });
    return;
  }
  cleanup(0);
}).catch(error => { console.error(error); cleanup(1); });
app.on('window-all-closed', () => {});
