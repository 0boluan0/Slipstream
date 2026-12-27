import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupStage, sizeLookup, fitEntry } from '../src/main/reading-window-size.js';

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

const standalone = {
  sourceText: 'coefficient', segments: [{ source: 'coefficient', status: 'done' }], lookup: { quote: 'coefficient' }, lookupStatus: 'loading',
};
const definition = { ...standalone, lookupStatus: 'done',
  lookup: { ...standalone.lookup, kind: 'concept', basis: 'general', meaning: '系数' } };
const measure = { lookupSequence: 4, revision: 7, height: 540 };
const screenForCard = { getDisplayMatching: () => display };

test('a contextual word can make room once after layout and returns to the original bounds', () => {
  const h = harness();
  Object.assign(h.pin, { lookupSequence: 4, revision: 7 });
  const loading = { lookup: { quote: 'estimate' }, lookupStatus: 'loading' };
  const done = { lookup: { ...loading.lookup, kind: 'concept', basis: 'contextual', meaning: '估计量' }, lookupStatus: 'done' };
  const inText = { ...measure, inText: true };
  const first = h.go(loading);
  assert.equal(fitEntry(h.pin, inText, screenForCard), false);
  assert.deepEqual(h.go(done), first);
  assert.equal(fitEntry(h.pin, measure, screenForCard), false);
  assert.equal(fitEntry(h.pin, { ...inText, lookupSequence: 2 }, screenForCard), false);
  h.pin.manuallyResized = true;
  assert.equal(fitEntry(h.pin, inText, screenForCard), false);
  h.pin.manuallyResized = false;
  assert(fitEntry(h.pin, inText, screenForCard));
  assert.equal(h.at.height, measure.height);
  assert.equal(fitEntry(h.pin, { ...inText, height: 660 }, screenForCard), false);
  assert.deepEqual(h.go(ready), bounds);
  assert.equal(fitEntry(h.pin, inText, screenForCard), false);
});

test('a single entry opens once, expands for a measured definition and restores its original position', () => {
  const h = harness();
  Object.assign(h.pin, { lookupSequence: 4, revision: 7 });
  const initial = h.go(standalone);
  assert(initial.height >= 360 && initial.height < 450);
  assert.equal(fitEntry(h.pin, measure, screenForCard), false, 'a preview does not move the card again');
  assert.deepEqual(h.go(definition), initial);
  assert(fitEntry(h.pin, measure, screenForCard));
  assert.equal(h.at.height, 540);
  assert.equal(h.at.y, display.workArea.y + display.workArea.height - 540);
  assert.equal(fitEntry(h.pin, { ...measure, height: 640 }, screenForCard), false);
  assert.equal(h.changes.length, 2);
  assert.deepEqual(h.go(ready), bounds);
  assert.equal(fitEntry(h.pin, measure, screenForCard), false);
});

test('late or unrelated word measurements never displace a different lookup or a manually sized card', () => {
  const h = harness();
  Object.assign(h.pin, { lookupSequence: 4, revision: 7 });
  const initial = h.go(definition);
  for (const bad of [{ revision: 8 }, { lookupSequence: 3 }, { height: -10 }, { height: NaN }, { height: '520' }]) {
    assert.equal(fitEntry(h.pin, { ...measure, ...bad }, screenForCard), false);
  }
  for (const flag of ['collapsed', 'referenceOnly']) {
    h.pin.view = { ...definition, [flag]: true };
    assert.equal(fitEntry(h.pin, measure, screenForCard), false);
  }
  h.pin.view = definition;
  h.pin.manuallyResized = true;
  assert.equal(fitEntry(h.pin, measure, screenForCard), false);
  assert.deepEqual(h.at, initial);
  h.pin.manuallyResized = false;
  h.go({ ...definition, sourceText: 'A longer paragraph about this coefficient.' });
  assert.equal(fitEntry(h.pin, measure, screenForCard), false);
  assert(h.at.height >= 640);
});

test('a recent definition fits a small display even after zooming and giving it extra height', () => {
  const h = harness();
  Object.assign(h.pin, { lookupSequence: 4, revision: 7 });
  h.at.width = 300;
  h.scale = 1.25;
  const panel = h.go(definition);
  assert(panel.height >= 490 && panel.height <= 550);
  const small = { id: 2, workArea: { y: -40, height: 548 } };
  assert(fitEntry(h.pin, { ...measure, height: 1800 }, { getDisplayMatching: () => small }));
  assert.equal(h.at.height, 548);
  assert.equal(h.at.y, -40);
});

test('the entry layout is reserved for a whole, standalone term in a completed paragraph', () => {
  const entry = lookupStage(definition);
  for (const mixed of [
    { captionOnly: true }, { handwriting: 'note' }, { formulaStatus: 'uncertain' },
    { segments: [] }, { segments: [...definition.segments, ...definition.segments] },
    ...[{ code: true }, { sourceVisible: true }, { status: 'pending' }]
      .map(flags => ({ segments: [{ ...definition.segments[0], ...flags }] })),
    { lookup: { ...definition.lookup, localCard: true } },
    { lookup: { ...definition.lookup, reference: true } },
  ]) assert.notEqual(lookupStage({ ...definition, ...mixed }), entry);
});
