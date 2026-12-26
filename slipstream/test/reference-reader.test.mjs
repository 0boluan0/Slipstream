import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createReferenceReader } from '../src/main/reference-reader.js';

const pending = () => new Error('reference-not-downloaded');
const requested = () => new Error('reference-download-requested');

function readerFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 100 });
  const reads = [], events = [];
  const input = { visible: false, content: null };
  const reader = createReferenceReader({
    async read({ download }) {
      reads.push(download);
      if (input.content) return input.content;
      throw download ? requested() : pending();
    },
  }, data => events.push([reader.status, data]), () => input.visible);
  t.after(() => reader.dispose());
  return { reads, events, input, reader };
}

test('passive references never cause a download, even after a failed edit', async t => {
  const { reads, input, reader } = readerFixture(t);
  await Promise.all([reader.load(), reader.load()]);
  await reader.refresh(true);
  assert.equal(reader.status, 'deferred');
  assert(reader.interrupted(pending()));
  assert(!reader.interrupted(new Error('reference-conflict')));
  input.visible = true;
  t.mock.timers.tick(600000);
  await tick();
  assert.deepEqual(reads, [false]);
});

test('a requested download backs off and only publishes data actually read from disk', async t => {
  const { reads, events, input, reader } = readerFixture(t);
  input.visible = true;
  await reader.load();
  await reader.refresh(true);
  assert.equal(reader.status, 'requested');
  t.mock.timers.tick(1000);
  await tick();
  assert.deepEqual(reads, [false, true, false]);
  input.content = { activePaperId: 'paper' };
  t.mock.timers.tick(1999);
  await tick();
  assert.equal(reader.status, 'requested');
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(events.at(-1), ['', input.content]);
  t.mock.timers.tick(600000);
  await tick();
  assert.deepEqual(reads, [false, true, false, false]);
});

test('waiting stops on timeout, close or app shutdown and can be retried', async t => {
  const { reads, events, input, reader } = readerFixture(t);
  input.visible = true;
  await reader.refresh(true);
  t.mock.timers.tick(245000);
  await tick();
  assert.equal(reader.status, 'retry');
  await reader.refresh(true);
  assert.equal(reader.status, 'requested');
  input.visible = false;
  reader.closeViewer();
  assert.equal(reader.status, 'deferred');
  const count = reads.length;
  t.mock.timers.tick(600000);
  await tick();
  assert.equal(reads.length, count);
  input.visible = true;
  const outstanding = reader.refresh(true);
  reader.dispose();
  const published = events.length;
  await outstanding;
  t.mock.timers.tick(600000);
  await tick();
  assert.equal(reads.length, count + 1);
  assert.equal(events.length, published);
});

test('a late first read cannot replace a newer selection or erase a pending edit', async t => {
  const { events, input, reader } = readerFixture(t);
  const { promise, resolve } = Promise.withResolvers();
  input.content = promise;
  const old = reader.load();
  input.content = { activePaperId: 'new' };
  await reader.refresh();
  resolve({ activePaperId: 'old' });
  await old;
  assert.deepEqual(events, [['', input.content]]);
  const newer = reader.refresh();
  assert(reader.interrupted(pending()));
  await newer;
  assert.equal(reader.status, 'deferred');
  assert.deepEqual(events.at(-1), ['deferred', undefined]);
});

test('the reference window can appear during a stalled read and recovers without a second open', async t => {
  const { reads, events, input, reader } = readerFixture(t);
  const response = Promise.withResolvers();
  input.content = response.promise;
  const opened = reader.open();
  t.mock.timers.tick(250);
  await opened;
  assert.equal(reader.status, 'opening');
  assert.equal(reads.length, 1);
  await reader.open();
  assert.equal(reads.length, 1);
  input.visible = true;
  response.resolve({ activePaperId: 'actual' });
  await tick();
  assert.deepEqual(events.at(-1), ['', { activePaperId: 'actual' }]);
});

test('retry after declined or unanswered access never publishes empty reference data', async t => {
  const { input, events, reader } = readerFixture(t);
  for (const status of ['denied', 'waiting']) {
    input.content = Promise.reject(new Error('documents-' + status));
    await reader.open();
    assert.deepEqual(events.at(-1), [status, undefined]);
  }
  input.content = { activePaperId: 'saved' };
  await reader.open();
  assert.deepEqual(events.at(-1), ['', input.content]);
});
