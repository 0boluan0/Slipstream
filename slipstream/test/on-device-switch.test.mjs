import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { createEngine } from '../src/main/local-reader/engine.js';

const never = () => assert.fail('cancelled operation reached the worker');
const read = server => server.id;

test('an image upgrades a text worker once and later paragraphs share it, respecting the queue', async t => {
  const { engine, starts, departures, ink } = rig(t);
  const finish = Promise.withResolvers();
  const text = (operation = read) => engine.use(operation, undefined, undefined, 'text');
  const busy = text(() => finish.promise);
  assert.equal(await text(), 1);
  const steps = [];
  const image = engine.use(read, undefined, () => steps.push('prepare'), 'reader', { onStage: step => steps.push(step) });
  const paragraph = text();
  await tick();
  assert.deepEqual(steps, ['queued']);
  assert.deepEqual(starts, ['text']);
  assert.equal(await engine.use(read, undefined, undefined, 'reader', { onlyIfIdle: true }), null);
  finish.resolve('ok');
  assert.equal(await busy, 'ok');
  await tick();
  assert.equal(departures.length, 1);
  assert.ok(steps.includes('prepare'), 'OCR can start while the text worker exits');
  departures[0].resolve();
  assert.deepEqual(await Promise.all([image, paragraph]), [2, 2]);
  assert.equal(await text(), 2);
  assert.equal(await engine.use(read, undefined, undefined, 'text', { onlyIfIdle: true }), 2);
  const handwriting = ink();
  await tick();
  departures[1].resolve();
  assert.equal(await handwriting, 3);
  assert.deepEqual(starts, ['text', 'reader', 'handwriting']);
});

test('two cold cards see only their own loading progress and cancellation detaches the first', async t => {
  const start = Promise.withResolvers(), loaded = Promise.withResolvers();
  let verified, starts = 0;
  const engine = createEngine({
    start: async (_signal, profile, onVerified) => {
      starts++;
      assert.equal(profile, 'text');
      verified = onVerified;
      await start.promise;
      onVerified();
      await loaded.promise;
      return { id: 23, close() {} };
    },
  });
  t.after(() => engine.close());
  const stages = [[], [], []], cancel = new AbortController();
  const run = (id, signal) => engine.use(read, signal, undefined, 'text', {
    onStage: stage => stages[id].push(stage),
  });
  const one = run(0, cancel.signal);
  await tick();
  assert.equal(typeof verified, 'function');
  assert.deepEqual(stages[0], ['verifying']);
  const two = run(1);
  cancel.abort();
  await assert.rejects(one, { name: 'AbortError' });
  start.resolve();
  await tick();
  const three = run(2);
  loaded.resolve();
  assert.deepEqual(await Promise.all([two, three]), [23, 23]);
  assert.deepEqual(stages, [['verifying'], ['verifying', 'starting', 'ready'], ['starting', 'ready']]);
  assert.equal(starts, 1);
});

test('closing the last waiting card stops a cold start and a late process must exit before a new request', async t => {
  const launch = Promise.withResolvers(), stopped = Promise.withResolvers();
  let starts = 0, exits = 0, running;
  const engine = createEngine({
    async start(signal) {
      if (++starts === 1) {
        running = signal;
        await launch.promise;
        return { close() { exits++; return stopped.promise; } };
      }
      return { id: 9, close() {} };
    },
  });
  t.after(() => engine.close());
  const cancel = new AbortController();
  const first = engine.use(never, cancel.signal, undefined, 'text');
  cancel.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert(running.aborted);
  const next = engine.use(read, undefined, undefined, 'text');
  launch.resolve();
  await tick();
  assert.equal(exits, 1);
  assert.equal(starts, 1);
  stopped.resolve();
  assert.equal(await next, 9);
});

test('a cancelled queued upgrade neither starts OCR nor unloads a shared text worker', async t => {
  const { engine, starts, departures } = rig(t);
  const finish = Promise.withResolvers(), cancel = new AbortController();
  const current = engine.use(() => finish.promise, undefined, undefined, 'text');
  await tick();
  const stages = [];
  const queued = engine.use(never, cancel.signal, never, 'reader', { onStage: stage => stages.push(stage) });
  const resumed = [];
  const text = engine.use(read, undefined, undefined, 'text', { onStage: stage => resumed.push(stage) });
  cancel.abort();
  await assert.rejects(queued, { name: 'AbortError' });
  assert.equal(await text, 1);
  finish.resolve();
  await current;
  assert.deepEqual(stages, ['queued']);
  assert.deepEqual(resumed, ['queued', 'ready']);
  assert.deepEqual(starts, ['text']);
  assert.equal(departures.length, 0);
});

test('optional checks cannot launch or change models, compete with a user request, or run under memory pressure', async t => {
  const { engine, starts, ink } = rig(t);
  const extra = () => engine.use(read, undefined, undefined, 'handwriting', { onlyIfIdle: true });
  assert.equal(await extra(), null);
  assert.deepEqual(starts, []);
  const waiting = Promise.withResolvers();
  const first = ink(() => waiting.promise);
  await tick();
  assert.equal(await extra(), null);
  waiting.resolve('done');
  await first;
  assert.equal(await extra(), 1);
  assert.equal(await engine.use(read, undefined, undefined, 'reader', { onlyIfIdle: true }), null);
  engine.setMemoryPressure(true);
  assert.equal(await extra(), null);
  assert.deepEqual(starts, ['handwriting']);
});

function rig(t) {
  const starts = [], departures = [];
  const engine = createEngine({
    start: async (signal, profile) => {
      signal.throwIfAborted();
      starts.push(profile);
      const id = starts.length;
      assert.equal(departures.length, id - 1);
      return { id, close() {
        const exited = Promise.withResolvers();
        departures.push(exited);
        return exited.promise;
      } };
    },
  });
  t.after(() => {
    engine.close();
    for (const stop of departures) stop.resolve();
  });
  return { engine, starts, departures,
    ink: (op = read, signal) => engine.use(op, signal, undefined, 'handwriting') };
}

test('a handwriting request waits for other readers and actual process exit, without starving behind new text', async t => {
  const { engine, starts, departures, ink } = rig(t);
  const finish = Promise.withResolvers();
  const old = engine.use(() => finish.promise);
  assert.equal(await engine.use(read), 1);
  const first = ink(), second = ink();
  const next = engine.use(read);
  await tick();
  assert.equal(departures.length, 0);
  finish.resolve('translated');
  assert.equal(await old, 'translated');
  await tick();
  assert.equal(starts.length, 1);
  assert.equal(departures.length, 1);
  departures[0].resolve();
  assert.deepEqual(await Promise.all([first, second]), [2, 2]);
  await tick();
  assert.equal(departures.length, 2);
  assert.deepEqual(starts, ['reader', 'handwriting']);
  departures[1].resolve();
  assert.equal(await next, 3);
  assert.deepEqual(starts, ['reader', 'handwriting', 'reader']);
});

test('a cancelled handwritten crop can leave the queue without displacing the active model', async t => {
  const { engine, ink, starts, departures } = rig(t);
  const finish = Promise.withResolvers();
  const reader = engine.use(() => finish.promise);
  const controller = new AbortController();
  const pending = ink(never, controller.signal);
  const next = engine.use(read);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(await next, 1);
  finish.resolve(42);
  assert.equal(await reader, 42);
  assert.equal(departures.length, 0);
  assert.deepEqual(starts, ['reader']);
});

test('quitting during a model switch rejects queued cards and never starts a late worker', async t => {
  const { engine, ink, starts, departures } = rig(t);
  await ink();
  const next = engine.use(never);
  const other = ink(never);
  await tick();
  engine.close();
  await assert.rejects(next, { name: 'AbortError' });
  await assert.rejects(other, { name: 'AbortError' });
  departures[0].resolve();
  await tick();
  assert.deepEqual(starts, ['handwriting']);
});

test('a failed optional model does not disable ordinary reading and never falls back to a different model', async t => {
  const profiles = [];
  const engine = createEngine({ start: async (_, profile) => {
    profiles.push(profile);
    if (profile === 'handwriting') throw new Error('integrity');
    return { id: 'regular', close() {} };
  } });
  t.after(engine.close);
  const failed = engine.use(never, undefined, undefined, 'handwriting');
  const normal = engine.use(read);
  await assert.rejects(failed, /integrity/u);
  assert.equal(await normal, 'regular');
  assert.deepEqual(profiles, ['handwriting', 'reader']);
});

test('switching first drafts waits for the previous weights to be released and reuses the new worker', async t => {
  const { engine, starts, departures } = rig(t);
  const run = (name, options) => engine.use(read, undefined, undefined, name, options);
  assert.equal(await run('ink-unimumer'), 1);
  assert.equal(await run('ink-formula', { onlyIfIdle: true }), null);
  const next = run('ink-formula');
  await tick();
  assert.deepEqual(starts, ['ink-unimumer']);
  departures[0].resolve();
  assert.equal(await next, 2);
  assert.equal(await run('ink-formula'), 2);
  const again = run('ink-unimumer');
  await tick();
  assert.deepEqual(starts, ['ink-unimumer', 'ink-formula']);
  departures[1].resolve();
  assert.equal(await again, 3);
  assert.deepEqual(starts, ['ink-unimumer', 'ink-formula', 'ink-unimumer']);
});

test('a specialised formula, a mixed note and an explanation use one worker at a time', async t => {
  const { engine, starts, departures, ink } = rig(t);
  const formula = (onlyIfIdle = false) => engine.use(read, undefined, undefined, 'ink-formula', { onlyIfIdle });
  assert.equal(await formula(true), null);
  assert.equal(await formula(), 1);
  assert.equal(await formula(true), 1);
  const note = ink();
  await tick();
  assert.deepEqual(starts, ['ink-formula']);
  departures[0].resolve();
  assert.equal(await note, 2);
  assert.equal(await formula(true), null);
  const explain = engine.use(read, undefined, undefined, 'text');
  await tick();
  assert.deepEqual(starts, ['ink-formula', 'handwriting']);
  departures[1].resolve();
  assert.equal(await explain, 3);
  assert.deepEqual(starts, ['ink-formula', 'handwriting', 'text']);
});
