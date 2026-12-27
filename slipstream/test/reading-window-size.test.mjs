import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupStage, sizeLookup } from '../src/main/reading-window-size.js';

const compose = { lookup: { kind: 'clarification' }, lookupStatus: 'composing' };
const answer = { ...compose, lookupStatus: 'loading' };
const term = { lookup: { kind: 'concept' } };
const ready = {};
const bounds = { x: 37, y: 598, width: 460, height: 242 };
const display = { id: 1, workArea: { y: 40, height: 800 } };

function harness() {
  const changes = [];
  const pin = { view: ready, window: {
    getBounds: () => ({ ...h.at }),
    setBounds: next => { h.at = next; changes.push(next); },
    webContents: { getZoomFactor: () => h.scale },
  } };
  const h = {
    at: { ...bounds }, changes, pin, scale: 1,
    go(view, screen = display) {
      const from = lookupStage(pin.view);
      pin.view = view;
      sizeLookup(pin, from, { getDisplayMatching: () => screen });
      assert(h.at.y >= screen.workArea.y && h.at.y + h.at.height <= screen.workArea.y + screen.workArea.height);
      return h.at;
    },
  };
  return h;
}

test('a question opens a small writing space and a single answer, with no growth on streaming or follow-ups', () => {
  const h = harness();
  const prompt = h.go(compose);
  assert(prompt.height - bounds.height >= 86 && prompt.height - bounds.height <= 150);
  const reply = h.go(answer);
  assert(reply.height >= 470 && reply.height <= 510);
  assert.deepEqual(h.go({ ...answer, lookupStatus: 'done' }), reply);
  assert.deepEqual(h.go(compose), reply);
  assert.deepEqual(h.go(answer), reply);
  assert.equal(h.changes.length, 2);
  assert.deepEqual(h.go(ready), bounds);
});

test('a term after a question expands once and retains the original edge position on dismissal', () => {
  const h = harness();
  h.go(compose);
  h.go(answer);
  const expanded = h.go(term);
  assert(expanded.height >= 640);
  assert.deepEqual(h.go(answer), expanded);
  assert.deepEqual(h.go(ready), bounds);
  assert.deepEqual(h.go({ lookupNotice: '需要重试' }), expanded);
  assert.deepEqual(h.go(ready), bounds);
});

test('manual placement, resizing, screen changes and small work areas take priority', () => {
  const h = harness();
  h.go(compose);
  h.at = { ...h.at, x: -210, y: 112 };
  h.go(answer);
  assert.deepEqual(h.go(ready), { ...bounds, x: -210, y: 112 });
  const tall = harness();
  tall.scale = 1.4;
  assert(tall.go(compose).height > h.go(compose).height);
  const compact = { id: 2, workArea: { y: -200, height: 421 } };
  tall.at = { ...tall.at, y: -147 };
  assert.equal(tall.go(answer, compact).height, compact.workArea.height);
  assert.equal(tall.go(ready, compact).y, -147);
  h.pin.manuallyResized = true;
  const fixed = { ...h.at };
  for (const v of [answer, term, ready]) assert.deepEqual(h.go(v), fixed);
  for (const mode of ['referenceOnly', 'collapsed']) {
    const other = harness();
    assert.deepEqual(other.go({ ...answer, [mode]: true }), bounds);
  }
});

test('a brief word meaning fits without growing on preview and gives way to a long explanation', () => {
  const h = harness();
  const word = { lookup: { quote: 'plot' }, lookupStatus: 'loading' };
  const open = h.go(word);
  assert(open.height >= 486 && open.height <= 520, 'keep room for the action under a short condition and the follow-up field');
  assert.deepEqual(h.go({ ...word, lookupPreview: { meaning: '图表' } }), open);
  const done = { lookup: { quote: 'plot', kind: 'concept', meaning: '图表', basis: 'contextual', note: '显示测量结果。' }, lookupStatus: 'done' };
  assert.deepEqual(h.go(done), open);
  const longer = h.go({ ...done, lookup: { ...done.lookup, meaning: '下文有更详细的定义。'.repeat(40) } });
  assert(longer.height >= 640);
  assert.deepEqual(h.go(done), longer);
  assert.deepEqual(h.go(ready), bounds);
});
