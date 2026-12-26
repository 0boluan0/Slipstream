import assert from 'node:assert/strict';
import test from 'node:test';
import comparison from '../src/main/reading-comparison.js';

const segment = { id: 0, status: 'done', source: 'First stop. Next stop.', translation: '第一站。下一站。' };
const request = { segmentId: 0, target: 'original', start: 17, end: 21, compose: true, fromComparison: 3 };
function setup(status = 'done') {
  return { generation: 2, revision: 8, lookupSequence: 3,
    view: { segments: [segment], lookup: { segmentId: 0, kind: 'clarification', meaning: '原问', quote: '' },
      lookupStatus: status, lookupDestination: 'local' },
    resumeLookup: { target: 'paragraph', segmentId: 0 } };
}
function visit(pin) {
  pin.comparison = comparison.forRequest(pin, request, 2);
  pin.lookupSequence++;
  pin.view.lookup = { segmentId: 0, quote: 'stop', kind: 'clarification' };
  pin.resumeLookup = { ...request };
}
test('only a current comparison can retain a single parent and only the original range continues it', () => {
  for (const status of ['done', 'composing']) {
    const pin = setup(status);
    visit(pin);
    const back = comparison.current(pin, 2);
    assert.equal(back.lookup.meaning, '原问');
    assert.equal(back.lookupStatus, status);
    assert.deepEqual(back.request, { target: 'paragraph', segmentId: 0 });
    const next = { target: 'original', segmentId: 0, start: 17, end: 21, question: '在这里呢？' };
    assert.equal(comparison.forRequest(pin, next, 2), back);
    assert.equal(comparison.forRequest(pin, { ...next, target: 'translation' }, 2), null);
    assert.equal(comparison.forRequest(pin, { ...next, start: 6, end: 10 }, 2), null);
    assert.equal(comparison.forRequest(pin, { ...next, segmentId: 1 }, 2), null);
    assert.throws(() => comparison.forRequest(pin, request, 2), /reading-invalid-input/);
  }
});
test('comparison data never comes from the renderer and cannot survive new material or a service change', () => {
  const pin = setup();
  for (const invalid of [{ fromComparison: true }, { segmentId: 1 }, { target: 'translation' }, { question: 'q' },
    { replyTo: 'id' }, { target: 'paragraph' }, { end: 51 }, { start: -1 }, { referenceSymbol: 'x' }]) {
    assert.throws(() => comparison.forRequest(pin, { ...request, ...invalid }, 2), /reading-invalid-input/);
  }
  const injected = { ...request, lookup: { meaning: 'outside' }, text: 'outside' };
  assert.equal(comparison.forRequest(pin, injected, 2).lookup, pin.view.lookup);
  assert.equal(comparison.forRequest(setup('loading'), request, 2), null);
  visit(pin);
  assert.equal(comparison.current(pin, 3), null);
  assert.equal(comparison.current({ ...pin, revision: 9 }, 2), null);
  assert.equal(comparison.current({ ...pin, view: { ...pin.view, lookup: null } }, 2), null);
  assert.equal(comparison.current({ ...pin, view: { ...pin.view, paperId: 'new' } }, 2), null);
  pin.view.segments = [{ ...segment, source: 'Other stop.' }];
  assert.equal(comparison.current(pin, 2), null);
});
test('an English lookup and asking about the lookup stay in the same comparison', () => {
  const pin = setup();
  pin.comparison = comparison.forRequest(pin, { ...request, target: undefined, compose: undefined }, 2);
  assert(pin.comparison);
  assert.equal(comparison.forRequest(pin, { segmentId: 0, start: 17, end: 21, target: 'original', question: '这是什么意思？' }, 2), pin.comparison);
  pin.view.lookup.kind = 'concept';
  assert.throws(() => comparison.forRequest(pin, request, 2), /reading-invalid-input/);
});

test('a comparison binds a Chinese lookup to the translation, even at identical English offsets', () => {
  const pin = setup();
  const child = { ...request, target: 'translation', start: 4, end: 7 };
  pin.comparison = comparison.forRequest(pin, child, 2);
  assert.equal(pin.comparison.translation.slice(4, 7), '下一站');
  const continuation = { segmentId: 0, start: 4, end: 7, target: 'translation', question: '指什么？' };
  assert.equal(comparison.forRequest(pin, continuation, 2), pin.comparison);
  assert.equal(comparison.forRequest(pin, { ...continuation, end: 8 }, 2), null);
  assert.equal(comparison.forRequest(pin, { ...continuation, target: 'original' }, 2), null);
  assert.equal(comparison.forRequest(pin, { ...continuation, target: undefined }, 2), null);
  assert.throws(() => comparison.forRequest(pin, { ...child, end: 9 }, 2), /reading-invalid-input/);
  pin.view.segments = [{ ...segment, translation: '第一站。终点站。' }];
  assert.equal(comparison.current(pin, 2), null);
});
