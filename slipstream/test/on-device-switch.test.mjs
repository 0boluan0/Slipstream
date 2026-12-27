import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { createEngine } from '../src/main/local-reader/engine.js';

const never = () => assert.fail('cancelled operation reached the worker');
const read = server => server.id;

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
