import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createDocumentAccess } from '../src/main/document-access.js';

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const children = [];
  const access = createDocumentAccess('/local/Documents/Slipstream', {
    fork(entry, argv, options) {
      assert.deepEqual(argv, []);
      assert.deepEqual(Object.keys(options.env), ['PATH']);
      const channel = Object.assign(new EventEmitter(), {
        kills: 0, requests: [],
        postMessage(value) { this.requests.push(value); },
        kill() { this.kills++; return true; },
      });
      children.push(channel);
      return channel;
    },
  });
  t.after(() => access.dispose());
  return { children, access };
}

test('library and references share only an in-flight folder test and receive no folder contents', async t => {
  const { children, access } = setup(t);
  assert.equal(children.length, 0);
  const first = access.check();
  const second = access.check();
  assert.equal(children.length, 1);
  assert.deepEqual(children[0].requests, ['/local/Documents/Slipstream']);
  children[0].emit('message', 'ready');
  assert.deepEqual(await Promise.all([first, second]), [undefined, undefined]);
  assert.equal(children[0].kills, 1);
  const retry = access.check();
  children[0].emit('exit', 1);
  children[1].emit('message', 'denied');
  await assert.rejects(retry, { message: 'documents-denied' });
});

test('a stalled directory cannot block a lookup or perform a queued save after its deadline', async t => {
  const { children, access } = setup(t);
  const list = access.check();
  let saved = false;
  const save = access.check({ quick: true }).then(() => { saved = true; });
  t.mock.timers.tick(1000);
  await assert.rejects(save, { message: 'documents-waiting' });
  assert.equal(children[0].kills, 0, 'the library is still waiting for a decision');
  children[0].emit('message', 'ready');
  await list;
  assert.equal(saved, false);
  const pending = access.check();
  t.mock.timers.tick(60000);
  await assert.rejects(pending, { message: 'documents-waiting' });
  assert.equal(children[1].kills, 1);
});

test('shutdown releases blocked access, ignores late successes and refuses new probes', async t => {
  const { children, access } = setup(t);
  const pending = access.check();
  children[0].kill = function () { return ++this.kills > 1; };
  access.dispose();
  children[0].emit('spawn');
  children[0].emit('message', 'ready');
  await assert.rejects(pending, { message: 'documents-unavailable' });
  await assert.rejects(access.check(), { message: 'documents-unavailable' });
  assert.deepEqual(children.map(c => c.kills), [2]);
});

test('unexpected helper messages and process failures are sanitized and recoverable', async t => {
  const { children, access } = setup(t);
  for (const event of ['message', 'error', 'exit']) {
    const pending = access.check();
    children.at(-1).emit(event, new Error('private filename'));
    await assert.rejects(pending, { message: 'documents-unavailable' });
  }
  const retry = access.check();
  children.at(-1).emit('message', 'ready');
  await retry;
});
