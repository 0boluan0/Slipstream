import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { createFormulaRuntime } from '../src/main/formula-runtime.js';
import { formulaFailure, formulaMessage } from '../src/main/formula-errors.js';

const cancelled = { isCancellation: true };
const picture = { width: 32, height: 32, data: Float32Array.of(0, 1, 0) };
const read = model => model.detect(picture, Date.now() + 60000);

test('readers can distinguish timeouts from a missing model and unusable symbols without seeing native diagnostics', () => {
  const timeout = formulaFailure(new Error('formula-ocr-timeout'));
  const missing = formulaFailure(Object.assign(new Error('/private/example'), { code: 'ENOENT' }));
  assert.equal(timeout.status, 'failed');
  assert.equal(missing.status, 'unavailable');
  assert.match(formulaMessage(timeout.reason), /超时/);
  assert.match(formulaMessage(missing.reason), /缺少/);
  assert.match(formulaMessage('formula-invalid-latex'), /符号/);
  assert.match(formulaMessage('formula-model-integrity'), /校验/);
  assert.doesNotMatch(JSON.stringify(formulaFailure(new Error('/private/example'))), /private/);
  assert.equal(formulaMessage('toString'), undefined);
});

function fixture(t, { autoExit = true } = {}) {
  const children = [];
  function fork(entry, args, options) {
    const child = Object.assign(new EventEmitter(), {
      entry, args, options, messages: [], stops: 0,
      postMessage(request) { this.messages.push(request); },
      kill() {
        this.stops++;
        if (autoExit) queueMicrotask(() => this.emit('exit', 0));
        return true;
      },
      reply(result, index = this.messages.length - 1) {
        this.emit('message', { id: this.messages[index].id, ...result });
      },
    });
    children.push(child);
    queueMicrotask(() => child.emit('spawn'));
    return child;
  }
  const runtime = createFormulaRuntime('/models', { fork });
  t.after(() => runtime.cleanup());
  return { ...runtime, children };
}

test('local formula detection starts on demand and sends no reader configuration', async t => {
  const { run, children } = fixture(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(run(controller.signal, read), cancelled);
  await run(undefined, () => 'nothing to recheck');
  assert.equal(children.length, 0);
  const pending = run(undefined, read);
  await tick();
  const [child] = children;
  assert.deepEqual(child.args, ['/models']);
  assert.deepEqual(child.options.env, { PATH: '/usr/bin:/bin' });
  assert.equal(child.options.stdio, 'ignore');
  assert.ok(!child.options.allowLoadingUnsignedLibraries);
  assert.deepEqual(Object.keys(child.messages[0]).sort(), ['deadline', 'id', 'input', 'kind']);
  assert.deepEqual(child.messages[0].input, picture);
  child.reply({ result: Float32Array.of(0.5) });
  assert.deepEqual(await pending, Float32Array.of(0.5));
});

test('one card owns all its passes and a cancelled waiting card never starts', async t => {
  const { run, children } = fixture(t);
  const active = new AbortController(), waiting = new AbortController();
  const first = run(active.signal, async model => {
    await read(model);
    return model.crop(Uint8Array.of(2), Date.now() + 4000);
  });
  const second = run(waiting.signal, read);
  const third = run(undefined, read);
  await tick();
  waiting.abort();
  await assert.rejects(second, cancelled);
  const [child] = children;
  assert.equal(child.stops, 0);
  assert.equal(child.messages.length, 1);
  child.reply({ result: new Float32Array() });
  await tick();
  assert.equal(child.messages[1].kind, 'crop');
  const crop = { latex: 'p', confidence: 0.9 };
  child.reply({ result: crop });
  assert.deepEqual(await first, crop);
  await tick();
  child.reply({ result: Float32Array.of(1) }, 0);
  child.reply({ result: Float32Array.of(2) });
  assert.deepEqual(await third, Float32Array.of(2));
  assert.deepEqual(child.messages.map(m => m.kind), ['detect', 'crop', 'detect']);
  assert.equal(children.length, 1);
  for (const { signal } of [active, waiting]) assert.equal(getEventListeners(signal, 'abort').length, 0);
});

test('closing a busy card stops inference immediately and the next card uses a fresh process', async t => {
  const { run, children } = fixture(t, { autoExit: false });
  const controller = new AbortController();
  const first = run(controller.signal, read);
  const next = run(undefined, read);
  await tick();
  controller.abort();
  await assert.rejects(first, cancelled);
  await tick();
  const [old] = children;
  assert.equal(old.stops, 1);
  assert.equal(children.length, 1);
  old.emit('exit', 0);
  await tick();
  const current = children[1];
  old.reply({ result: Float32Array.of(0) });
  current.reply({ result: Float32Array.of(1) });
  assert.deepEqual(await next, Float32Array.of(1));
  current.emit('exit', 0);
});

test('a crashed helper never replays an image or exposes native error details', async t => {
  const { run, children } = fixture(t);
  const first = run(undefined, read);
  await tick();
  children[0].emit('exit', 1);
  await assert.rejects(first, { message: 'formula-worker-failed' });
  assert.equal(children.length, 1);
  const second = run(undefined, read);
  await tick();
  children[1].reply({ error: '/private/document.png' });
  await assert.rejects(second, { message: 'formula-worker-failed' });
  const missing = run(undefined, read);
  await tick();
  children.at(-1).reply({ error: 'ENOENT' });
  await assert.rejects(missing, { code: 'ENOENT' });
});

test('a stopped inference deadline retires a stuck child even when it never responds', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 500 });
  const { run, children } = fixture(t);
  const pending = run(undefined, model => model.detect(picture, 750));
  await tick();
  t.mock.timers.tick(250);
  await assert.rejects(pending, { message: 'formula-ocr-timeout' });
  assert.equal(children[0].stops, 1);
});

test('an unannounced warning trims the formula worker and a failed read keeps the regular timer', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { run, children, setMemoryPressure } = fixture(t);
  setMemoryPressure(false, () => 'warning');
  const first = run(undefined, read);
  await tick();
  const [one] = children;
  t.mock.timers.tick(12000);
  assert.equal(one.stops, 0);
  one.reply({ result: new Float32Array() });
  await first;
  t.mock.timers.tick(12000);
  assert.equal(one.stops, 1);
  setMemoryPressure(false, () => { throw new Error('unavailable'); });
  const second = run(undefined, read);
  await tick();
  const two = children[1];
  two.reply({ result: new Float32Array() });
  await second;
  t.mock.timers.tick(44999);
  assert.equal(two.stops, 0);
  t.mock.timers.tick(1);
  assert.equal(two.stops, 1);
});

test('release after 45 seconds idle, on memory pressure, or shortly after an active job', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { run, children, setMemoryPressure } = fixture(t);
  const first = run(undefined, read);
  await tick();
  const [one] = children;
  setMemoryPressure(true);
  t.mock.timers.tick(2000);
  assert.equal(one.stops, 0);
  one.reply({ result: new Float32Array() });
  await first;
  t.mock.timers.tick(1000);
  assert.equal(one.stops, 1);
  setMemoryPressure(false);
  const second = run(undefined, read);
  await tick();
  const two = children[1];
  two.reply({ result: new Float32Array() });
  await second;
  t.mock.timers.tick(44999);
  assert.equal(two.stops, 0);
  t.mock.timers.tick(1);
  assert.equal(two.stops, 1);
  const third = run(undefined, read);
  await tick();
  const three = children[2];
  three.reply({ result: new Float32Array() });
  await third;
  setMemoryPressure(true);
  assert.equal(three.stops, 1);
});

test('quitting releases a busy child and cancels the queue without starting new work', async t => {
  const { run, children, cleanup } = fixture(t);
  const first = run(undefined, read), second = run(undefined, read);
  await tick();
  await Promise.all([assert.rejects(first, cancelled), assert.rejects(second, cancelled), cleanup()]);
  assert.equal(children.length, 1);
  assert.equal(children[0].stops, 1);
});

test('a worker lost on its second card cannot silently restart halfway through that card', async t => {
  const { run, children } = fixture(t);
  const first = run(undefined, read);
  await tick();
  children[0].reply({ result: new Float32Array() });
  await first;
  const second = run(undefined, async model => {
    await assert.rejects(read(model));
    await tick();
    return read(model);
  });
  const failed = assert.rejects(second, { message: 'formula-worker-failed' });
  await tick();
  children[0].emit('exit', 1);
  await tick();
  await tick();
  children[1]?.reply({ result: new Float32Array() });
  await failed;
  assert.equal(children.length, 1);
});

test('an unresponsive retiring process cannot block the queue indefinitely or create a second model', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { run, children, cleanup } = fixture(t, { autoExit: false });
  const controller = new AbortController();
  const first = run(controller.signal, read);
  const waiting = run(undefined, read);
  await tick();
  controller.abort();
  await assert.rejects(first, cancelled);
  t.mock.timers.tick(2000);
  await assert.rejects(waiting, { message: 'formula-worker-failed' });
  assert.equal(children.length, 1);
  await cleanup();
  children[0].emit('exit', 0);
});
