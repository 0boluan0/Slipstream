import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, rename, symlink } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyFiles } from '../src/main/local-reader/pack.js';

test('a model or runtime replacement must match the published size, file type and digest', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'local-reader-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'engine');
  const files = { engine: { size: 3, sha256: createHash('sha256').update('abc').digest('hex') } };
  await assert.rejects(verifyFiles(dir, files));
  await writeFile(file, 'abc');
  await verifyFiles(dir, files);
  await writeFile(file, 'abd');
  await assert.rejects(verifyFiles(dir, files), /local-reader-integrity/);
  await writeFile(file, 'abc');
  await rename(file, file + '.original');
  await symlink(file + '.original', file);
  await assert.rejects(verifyFiles(dir, files), /local-reader-integrity/);
});

test('the executable directory cannot add a library and verification honours cancellation', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'reader-lib-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, 'side.dylib'), 'abc');
  await assert.rejects(verifyFiles(dir, {}, { exact: true }), /local-reader-integrity/);
  await assert.rejects(verifyFiles(dir, { 'side.dylib': {} }, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('verification checks the final partial block and later files with different sizes', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'reader-model-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = Buffer.alloc(3 * 1024 * 1024 + 17, 31);
  const files = {};
  for (const [name, bytes] of [['weights', data], ['other', Buffer.from('vision')]]) {
    await writeFile(path.join(dir, name), bytes);
    files[name] = { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  await verifyFiles(dir, files);
  data[data.length - 1] ^= 1;
  await writeFile(path.join(dir, 'weights'), data);
  await assert.rejects(verifyFiles(dir, files), /local-reader-integrity/);
});

test('an earlier file replaced while the rest of the pack is checked fails verification', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'reader-swap-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const name of ['first', 'last', 'replacement']) {
    await writeFile(path.join(dir, name), name === 'replacement' ? 'bad' : 'abc');
  }
  const sha256 = createHash('sha256').update('abc').digest('hex');
  let replaced = false;
  const files = {
    first: { size: 3, sha256 },
    last: {
      // Deterministic hand-off to a second writer without a timer race.
      get size() {
        if (!replaced) renameSync(path.join(dir, 'replacement'), path.join(dir, 'first'));
        replaced = true;
        return 3;
      },
      sha256,
    },
  };
  await assert.rejects(verifyFiles(dir, files), /local-reader-integrity/);
  assert.equal(replaced, true);
});

test('independent formula crops restore only unambiguous delimiters, without rewriting letters', async () => {
  const { reconcileFormulas } = await import('../src/main/local-reader/formulas.js');
  const formula = { latex: 'B t = \\theta t', confidence: .7 };
  const source = 'Given Bt = \\theta t for scalar \\theta, apply $C$ to t.';
  const value = reconcileFormulas({ source, uncertain: [] }, { formulas: [formula] });
  assert.equal(value.source, 'Given $Bt = \\theta t$ for scalar $\\theta$, apply $C$ to t.');
  assert.deepEqual(value.uncertain, []);
  for (const s of ['When $Bt = \\theta u$', 'When $B\\mathbf{t} = \\theta t$', 'When $B_t = \\theta t$', 'When Bt = \\theta tx']) {
    const conflict = reconcileFormulas({ source: s, uncertain: [] }, { formulas: [formula] });
    assert.ok(conflict.uncertain.length);
    assert.ok(!conflict.source.includes('$Bt = \\theta t$'));
  }
  const existing = 'With $p_{3}$ and $p_3$, return 2.';
  const check = reconcileFormulas({ source: existing, uncertain: [] }, { formulas: [{ latex: 'p _ { 3 }', confidence: .8 }] });
  assert.equal(check.source, existing);
  assert.deepEqual(check.uncertain, []);
  const edge = reconcileFormulas({ source: existing, uncertain: ['原注'] }, { formulas: [], clippedBottomY: 0 });
  assert.equal(edge.uncertain.length, 2);
});

test('one card cancelling during loading cannot cancel another card or leak a warm model', async () => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  let starts = 0, closed = 0;
  const ready = Promise.withResolvers();
  const engine = createEngine({
    async start() { starts++; await ready.promise; return { close: () => closed++ }; },
    idleMs: 12,
  });
  const a = new AbortController();
  const first = engine.use(() => assert.fail('cancelled card ran'), a.signal);
  const second = engine.use(() => 'ok');
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  ready.resolve();
  assert.equal(await second, 'ok');
  assert.equal(starts, 1);
  assert.equal(closed, 0);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(closed, 1);
  await engine.use(() => {});
  engine.close();
  assert.equal(starts, 2);
  assert.equal(closed, 2);
});

test('image preparation overlaps boot, stops on startup failure and cannot retire a healthy server', async t => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  const boot = Promise.withResolvers();
  let starts = 0, closed = 0, preparation;
  const engine = createEngine({ start: async () => {
    if (++starts === 1) return boot.promise;
    return { close: () => closed++ };
  } });
  t.after(engine.close);
  const blocked = engine.use(() => assert.fail('no server'), undefined, signal => {
    preparation = signal;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  });
  await Promise.resolve();
  assert(preparation && !preparation.aborted, 'image processing starts while the model is loading');
  boot.reject(new Error('invalid pack'));
  await assert.rejects(blocked, /invalid pack/);
  assert(preparation.aborted);
  const read = (_server, running, source) => {
    assert.equal(running.aborted, false);
    return source;
  };
  assert.equal(await engine.use(read, undefined, async () => 'new selection'), 'new selection');
  const missing = Object.assign(new Error('no OCR model'), { code: 'ENOENT' });
  await assert.rejects(engine.use(read, undefined, async () => { throw missing; }), /no OCR model/);
  assert.equal(closed, 0);
  assert.equal(await engine.use(read, undefined, async () => 'still working'), 'still working');
  assert.equal(starts, 2);
});

test('memory pressure retires an idle model and never interrupts work on either card', async t => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let starts = 0, closed = 0;
  const engine = createEngine({ start: async () => ({ id: ++starts, close: () => closed++ }) });
  t.after(engine.close);
  const id = server => server.id;
  assert.equal(await engine.use(id), 1);
  engine.setMemoryPressure(true);
  assert.equal(closed, 1);
  const finish = Promise.withResolvers();
  const active = engine.use(() => finish.promise);
  assert.equal(await engine.use(id), 2);
  engine.setMemoryPressure(true);
  t.mock.timers.tick(60000);
  assert.equal(closed, 1);
  finish.resolve('transcription');
  assert.equal(await active, 'transcription');
  // A translation submitted in the same turn can reuse the transcription slot.
  assert.equal(await engine.use(id), 2);
  t.mock.timers.tick(2000);
  assert.equal(closed, 2);
  engine.setMemoryPressure(false);
  assert.equal(await engine.use(id), 3);
  t.mock.timers.tick(44000);
  assert.equal(closed, 2);
  t.mock.timers.tick(1000);
  assert.equal(closed, 3);
});

test('system pressure without a notification allows a quick follow-up and releases the idle reader', async t => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let level = 'warning', starts = 0, closed = 0;
  const engine = createEngine({ start: async () => ({ id: ++starts, close: () => closed++ }) });
  t.after(engine.close);
  engine.setMemoryPressure(false, () => level);
  const read = server => server.id;
  assert.equal(await engine.use(read), 1);
  t.mock.timers.tick(9000);
  assert.equal(await engine.use(read), 1);
  t.mock.timers.tick(11000);
  assert.equal(closed, 0);
  t.mock.timers.tick(1000);
  assert.equal(closed, 1);
  level = 'critical';
  assert.equal(await engine.use(read), 2);
  t.mock.timers.tick(1000);
  assert.equal(closed, 2);
  level = 'normal';
  assert.equal(await engine.use(read), 3);
  t.mock.timers.tick(44000);
  assert.equal(closed, 2);
  engine.setMemoryPressure(true);
  assert.equal(closed, 3);
});

test('a warning after the final token is noticed only while the model is retained idle', async t => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  let level = 'normal', samples = 0, closed = 0;
  const engine = createEngine({ start: async () => ({ close: () => closed++ }) });
  t.after(engine.close);
  engine.setMemoryPressure(false, () => { samples++; return level; });
  t.mock.timers.tick(60000);
  assert.equal(samples, 0);
  await engine.use(() => 'translation');
  t.mock.timers.tick(14000);
  assert.equal(closed, 0);
  level = 'warning';
  t.mock.timers.tick(6000);
  assert.equal(closed, 1);
  const before = samples;
  t.mock.timers.tick(60000);
  assert.equal(samples, before);
  level = 'normal';
  await engine.use(() => 'next card');
  const finish = Promise.withResolvers();
  const active = engine.use(() => finish.promise);
  const stopped = samples;
  t.mock.timers.tick(60000);
  assert.equal(samples, stopped);
  assert.equal(closed, 1);
  finish.resolve('done');
  await active;
  engine.close();
  const after = samples;
  t.mock.timers.tick(60000);
  assert.equal(samples, after);
  assert.equal(closed, 2);
});

test('a failed start can retry, and quitting aborts a request without waiting for idle', async () => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  let tries = 0, closed = 0;
  const engine = createEngine({
    async start() {
      if (++tries === 1) throw new Error('bad-install');
      return { close: () => closed++ };
    },
  });
  await assert.rejects(engine.use(() => {}), /bad-install/);
  const began = Promise.withResolvers();
  const work = engine.use((_instance, signal) => new Promise((_r, reject) => {
    began.resolve();
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  await began.promise;
  engine.close();
  await assert.rejects(work, { name: 'AbortError' });
  assert.equal(closed, 1);
});

test('local connection rejects truncated, malformed and excessive events', async () => {
  const { completionEvents } = await import('../src/main/local-reader/engine.js');
  const read = (...chunks) => Array.fromAsync(completionEvents(chunks));
  assert.deepEqual(await read('data: {"v', '":7}\r\n', '\r\ndata: [DONE]\n\n'), [{ v: 7 }]);
  await assert.rejects(read('data: {}\n'), /incomplete/);
  await assert.rejects(read('data: xxx\n\n'), /invalid/);
  await assert.rejects(read('a'.repeat(4000000)), /invalid/);
});

test('the installed reader requires no credential, URL or cloud fallback', async () => {
  const { isBackendReadyForFullAnalysis, analysisLocationForSettings } = await import('../src/renderer/utils/setupReadiness.mjs');
  const { getProcessingPrivacyDisclosure } = await import('../src/renderer/utils/processingPrivacy.mjs');
  const { isLoadedSettingsPayload } = await import('../src/renderer/utils/settingsLoad.mjs');
  const { default: destinations } = await import('../src/shared/ocr-review-destination.cjs');
  const config = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'Qwen3-VL-4B-Instruct', hasLocalReader: true };
  assert.ok(isLoadedSettingsPayload(config));
  assert.equal(analysisLocationForSettings(config), 'local');
  assert.equal(getProcessingPrivacyDisclosure(config).location, 'local');
  assert.equal(isBackendReadyForFullAnalysis(config), true);
  assert.equal(isBackendReadyForFullAnalysis({ ...config, hasLocalReader: false }), false);
  const dest = destinations.ocrReviewDestinationForSettings(config, 'local');
  assert.deepEqual(dest, { activeBackend: 'on_device', processingLocation: 'local', endpoint: '' });
  assert.throws(() => destinations.createOcrReviewDestinationDescriptor({ ...dest, endpoint: 'https://example.com' }));
});

test('reader installation requires an explicit download, allows one transfer, and cancels cleanly', async () => {
  const { createManager } = await import('../src/main/local-reader/manager.js');
  let requests = 0;
  const manager = createManager({
    present: () => false,
    install: ({ signal, onProgress }) => new Promise((_resolve, reject) => {
      requests++;
      onProgress(35);
      signal.addEventListener('abort', () => reject(signal.reason));
    }),
  });
  const decline = { showMessageBox: async () => ({ response: 0 }) };
  const accept = { showMessageBox: async () => ({ response: 1 }) };
  assert.equal((await manager.manage('install', null, decline)).status, 'cancelled');
  assert.equal(requests, 0);
  const run = manager.manage('install', null, accept);
  await Promise.resolve();
  assert.equal((await manager.manage('status')).percent, 35);
  assert.equal((await manager.manage('install', null, accept)).status, 'busy');
  await manager.manage('cancel');
  assert.equal((await run).status, 'cancelled');
  assert.equal(requests, 1);
  assert.equal((await manager.manage('status')).status, 'missing');
  assert.equal((await manager.manage({ action: 'install', url: 'other' })).status, 'invalid');
});

test('plain prose reaches the local model once, while math uses protected tokens and restores verbatim', async () => {
  const { createReadingProcessor } = await import('../src/main/reading-service.js');
  const seen = [];
  const read = createReadingProcessor(async (...args) => {
    const input = JSON.parse(args[4]);
    seen.push(input);
    return JSON.stringify({ translation: input.translationExcerpt ? '仅当 [[SLIPSTREAM_MATH_0]]。' : '正在排队。', terms: [] });
  });
  const options = { settingsSnapshot: { activeBackend: 'on_device' }, withTerms: true, preserveMath: true };
  await read({ ...options, text: 'Pending.' });
  assert.deepEqual(seen[0], { excerpt: 'Pending.' });
  const result = await read({ ...options, text: 'Only if $T > 0$.' });
  assert.equal(seen[1].translationExcerpt, 'Only if [[SLIPSTREAM_MATH_0]].');
  assert.equal(result.translation, '仅当 $T > 0$。');
});

test('a broken local connection retires that worker but never replays an in-flight reading', async () => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  let starts = 0, closes = 0, calls = 0;
  const engine = createEngine({ start: async () => ({ id: ++starts, close: () => closes++ }) });
  for (const code of ['ECONNREFUSED', 'ENOENT', 'EPIPE', 'ECONNRESET']) {
    await assert.rejects(engine.use(() => {
      calls++;
      throw Object.assign(new Error('connection lost'), { code });
    }), { code });
    assert.equal(closes, calls);
    assert.equal(await engine.use(server => server.id), calls + 1);
  }
  assert.equal(calls, 4);
  assert.equal(starts, 5);
  engine.close();
  assert.equal(closes, 5);
});

test('a card cancellation and its socket reset leave the other card on the same worker', async () => {
  const { createEngine } = await import('../src/main/local-reader/engine.js');
  let starts = 0, closes = 0;
  const engine = createEngine({ start: async () => ({ id: ++starts, close: () => closes++ }) });
  const controller = new AbortController();
  await assert.rejects(engine.use(() => {
    controller.abort();
    throw Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
  }, controller.signal), { name: 'AbortError' });
  assert.equal(await engine.use(server => server.id), 1);
  assert.equal(closes, 0);
  engine.close();
});

test('quitting during a transfer waits for its private staging cleanup, not the download', async () => {
  const { createManager } = await import('../src/main/local-reader/manager.js');
  const started = Promise.withResolvers(), cleanup = Promise.withResolvers();
  const manager = createManager({
    install: async ({ signal }) => {
      started.resolve();
      try {
        await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      } finally {
        await cleanup.promise;
      }
    },
  });
  const install = manager.manage('install', null, { showMessageBox: async () => ({ response: 1 }) });
  await started.promise;
  let stopped = false;
  const stop = manager.cancel().then(() => { stopped = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert(!stopped);
  cleanup.resolve();
  await stop;
  assert.equal((await install).status, 'cancelled');
  assert.equal(manager.cancel(), undefined);
});
