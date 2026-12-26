'use strict';

// Controlled processors only: verify scheduling with three real reading segments.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { createReadingPins } = require('../src/main/reading-pins');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-reading-priority-'));
app.setPath('userData', path.join(work, 'profile'));
app.setPath('sessionData', path.join(work, 'session'));
app.on('window-all-closed', () => {});
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, label) {
  const end = Date.now() + 10000;
  while (Date.now() < end) { if (await predicate()) return; await pause(20); }
  throw new Error(`Timed out: ${label}`);
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
}
let manager;
function cleanup() {
  manager?.dispose();
  for (const window of BrowserWindow.getAllWindows()) window.destroy();
  fs.rmSync(work, { recursive: true, force: true });
}
app.whenReady().then(async () => {
  app.dock?.hide();
  function OffscreenWindow(options) {
    const window = new BrowserWindow({ ...options, show: false });
    window.show = window.showInactive = window.focus = () => {};
    return window;
  }
  const jobs = [], reviews = [], order = [];
  manager = createReadingPins({ BrowserWindow: OffscreenWindow, ipcMain, screen,
    getSettings: () => ({ setupMode: 'full', activeBackend: 'custom', activeModel: 'local-fixture',
      customEndpointUrl: 'http://127.0.0.1:11434/v1' }), getMainWindow: () => null, captureSupported: false,
    processReadingText: options => {
      assert.equal(options.kind, 'translate');
      assert.equal(options.deferTermReview, true);
      const index = jobs.length, job = deferred();
      jobs.push(job); order.push(`translate-${index}`);
      return job.promise.then(() => ({ translation: `第 ${index + 1} 段译文。`, terms: [], termsStatus: 'reviewing',
        reviewTerms: () => {
          order.push(`review-${index}`);
          const review = deferred(); reviews.push(review);
          return review.promise.then(() => ({ terms: [], termsStatus: 'ready' }));
        } }));
    } });
  const source = ['A first paragraph explains the average.', 'A second paragraph explains the variance.',
    'A third paragraph explains the distribution.'].join('\n\n');
  assert(manager.openText(source).success);
  await until(() => jobs.length === 2, 'two initial translation slots');
  assert.equal(reviews.length, 0);
  jobs[0].resolve();
  await until(() => jobs.length === 3, 'third paragraph receives a free slot');
  assert.equal(reviews.length, 0, 'optional review must not occupy the slot needed by a later paragraph');
  jobs[1].resolve(); await pause(40);
  assert.equal(reviews.length, 0, 'all prose finishes before optional review starts');
  jobs[2].resolve();
  await until(() => reviews.length === 2, 'bounded review workers');
  assert.deepEqual(order.slice(0, 3), ['translate-0', 'translate-1', 'translate-2']);
  reviews[0].resolve();
  await until(() => reviews.length === 3, 'third review follows a completed review');
  reviews[1].resolve(); reviews[2].resolve();
  const reader = BrowserWindow.getAllWindows()[0];
  await until(async () => (await reader.webContents.executeJavaScript('window.readingPin.act("ready")')).state.phase === 'done', 'completed reading');
  const state = (await reader.webContents.executeJavaScript('window.readingPin.act("ready")')).state;
  assert.equal(state.segments.length, 3);
  assert(state.segments.every(segment => segment.status === 'done' && segment.termsStatus === 'ready'));
  console.log('Reading priority native checks passed: three prose segments start before optional reviews; translation and review concurrency each remain two. API 0; no visible windows.');
  cleanup(); app.exit(0);
}).catch(error => { console.error(error); cleanup(); app.exit(1); });
setTimeout(() => { console.error('Reading priority check exceeded 30 seconds.'); cleanup(); app.exit(1); }, 30000).unref();
