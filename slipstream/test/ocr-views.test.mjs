import test from 'node:test';
import assert from 'node:assert/strict';
import { createOcrViews } from '../src/main/ocr-views.js';

test('the same selection shares its two character layouts with the formula pass, never with another selection', async () => {
  const calls = [];
  const read = async (bytes, options) => {
    calls.push({ bytes, ...options });
    return { text: bytes.toString(), blocks: [{ characters: [{ x: options.padEdges ? 15 : 13 }] }] };
  };
  const bytes = Buffer.from('one');
  const first = createOcrViews(read, bytes);
  const second = createOcrViews(read, Buffer.from('two'));
  const [original, padded, repeated, other] = await Promise.all([
    first.original(), first.padded(), first.original(), second.original(),
  ]);
  assert.equal(original, repeated);
  assert.equal(await first.padded(), padded);
  assert.notDeepEqual(padded.blocks, original.blocks);
  assert.equal(other.text, 'two');
  assert.equal(calls.length, 3);
  assert(calls.every(call => call.characters === true));
  assert.equal(calls.filter(call => call.bytes === bytes).length, 2);
});

test('a failed optional layout can be retried without discarding its counterpart', async () => {
  let count = 0;
  const views = createOcrViews(async (_, { padEdges }) => {
    if (padEdges && !count++) throw new Error('native read interrupted');
    return { text: 'known words' };
  }, Buffer.from('one'));
  const first = await views.original();
  await assert.rejects(views.padded(), /interrupted/);
  assert.equal((await views.padded()).text, 'known words');
  assert.equal(await views.original(), first);
  assert.equal(count, 2);
});

test('cancelled views cannot return old text or invoke more native recognition', async () => {
  const controller = new AbortController();
  let count = 0;
  const views = createOcrViews(async (_, { signal }) => {
    assert.equal(signal, controller.signal);
    count++;
    return { text: 'old' };
  }, Buffer.from('one'), { signal: controller.signal });
  await views.original();
  controller.abort();
  for (const read of [views.original, views.padded]) await assert.rejects(read(), { isCancellation: true });
  assert.equal(count, 1);
});
