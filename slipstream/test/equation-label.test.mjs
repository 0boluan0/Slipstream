import test from 'node:test';
import assert from 'node:assert/strict';
import formulas from '../src/main/local-reader/formulas.js';
import math from '../src/shared/reading-math.cjs';

const body = String.raw`D(x_t) = \mathbf{x}_0 - a^2`;
function sample() {
  const value = { source: 'For the given input $x$, we obtain\n$\\displaystyle ' + body + '$\nRepeat once.',
    uncertain: ['检查字形。'] };
  const detected = { size: { width: 800, height: 200 }, formulas: [
    { display: false, latex: 'x', confidence: .9 },
    { display: true, x: 260, y: 72, w: 288, h: 60, confidence: .85,
      latex: String.raw`D ( x _ { t } ) = \mathbf { x } _ { 0 } - a ^ { 2 }` },
  ] };
  const view = () => ({ blocks: [{ text: '(7b)', confidence: 1, boundingBox: { x: .9, y: .42, w: .05, h: .12 } }] });
  return { value, detected, a: view(), b: view() };
}
const locate = s => formulas.formulaAreas(s.detected, s.a, s.b);
const read = s => formulas.missingEquationNumber(s.value.source, s.detected, locate(s));

test('tie a missing number to the exact printed expression without editing the original or the question', () => {
  for (const [left, right] of [['$\\displaystyle ', '$'], ['$$', '$$'], ['\\[', '\\]']]) {
    const s = sample(), literal = left + body + right;
    s.value.source = 'Compare $x$.\n' + literal + '.\nRepeat once.';
    const before = structuredClone(s);
    assert.deepEqual(read(s), { literal, text: '(7b)' });
    assert.deepEqual(s, before);
    const { number } = locate(s).boxes[0];
    assert.equal(number.text, '(7b)');
    assert.ok(number.x <= 720 && number.x + number.w >= 760);
    assert.ok(number.y <= 92 && number.y + number.h >= 116);
    assert.equal(locate(s).boxes[0].latex, undefined);
  }
});

test('the same shape, conflicting number, duplicate location or duplicate label cannot create a link', () => {
  for (const edit of [
    s => { s.b.blocks[0].boundingBox.x = .82; },
    s => { s.b.blocks[0].text = '(8)'; },
    s => { s.a.blocks.push(s.a.blocks[0]); },
    s => { s.b.blocks[0].text = s.a.blocks[0].text = '(7b) read'; },
    s => {
      s.detected.formulas.push({ ...s.detected.formulas[1], y: 6, h: 36 });
      for (const view of [s.a, s.b]) view.blocks.push({ ...view.blocks[0],
        boundingBox: { ...view.blocks[0].boundingBox, y: .82 } });
    },
  ]) {
    const s = sample();
    edit(s);
    assert.ok(locate(s).boxes.every(b => !b.number), String(edit));
  }
});

test('preserve the source when position, number, formula glyphs or alignment are ambiguous', () => {
  for (const edit of [
    s => { s.a = null; },
    s => { s.b.blocks[0].text = '(7d)'; },
    s => { s.b.blocks[0].confidence = .6; },
    s => { s.a.blocks[0].boundingBox.x = .35; },
    s => { s.a.blocks[0].boundingBox.y = .9; },
    s => { s.b.blocks[0].boundingBox.h = -1; },
    s => { s.a.blocks.push(s.a.blocks[0]); },
    s => { s.detected.clippedBottomY = 178; },
    s => { s.detected.formulas[1].reviewEdge = true; },
    s => { s.detected.formulas[1].confidence = .4; },
    s => { s.detected.formulas.push(s.detected.formulas[1]); },
    s => { s.value.source = s.value.source.replace('x_t', 'x_s'); },
    s => { s.value.source = s.value.source.replace('mathbf', 'mathrm'); },
    s => { s.value.source = s.value.source.replace(' - ', ' + '); },
    s => { s.value.source = s.value.source.replace('a^2', 'a^{20}'); },
    s => { s.value.source = s.value.source.replace('\n$', ' then $'); },
    s => { s.value.source += '\n$$' + body + '$$'; },
    s => { s.value.source = s.value.source.replace('$\n', '$ (7b)\n'); },
    s => { s.value.source = s.value.source.replace('$\n', '$\n(7d)\n'); },
    s => { s.value.source = '$$' + body + ' \\tag{7c}$$'; },
    s => { s.value.source = '$$' + body + ' \\eqno(8)$$'; },
  ]) {
    const s = sample();
    edit(s);
    const before = structuredClone(s.value);
    assert.equal(read(s), null, String(edit));
    assert.deepEqual(s.value, before);
  }
});

test('do not join adjacent digits during comparison, or add another label to an already tagged display', () => {
  const s = sample();
  s.detected.formulas[1].latex = 'z=x_{1}2';
  for (const body of ['z=x_{12}', 'z=x_{1}2 \\tag{7b}']) {
    s.value.source = '$$' + body + '$$';
    assert.equal(read(s), null);
  }
});

test('copy the visible number only for an intact, unique expression, never an uncertain or injected label', () => {
  const s = sample(), annotation = read(s);
  const original = '结果如下。\n' + annotation.literal + '。';
  const copy = math.withEquationNumber(original, annotation);
  assert.equal(copy, '结果如下。\n$$\\displaystyle ' + body + ' \\tag{7b}$$。');
  assert.equal(math.withEquationNumber(copy, annotation), copy);
  for (const change of [
    original.replace('x_t', 'x_u'), original + '\n' + annotation.literal,
    original + ' (7b)', '`' + annotation.literal + '`', original + ' (8)',
  ]) assert.equal(math.withEquationNumber(change, annotation), change);
  assert.equal(math.withEquationNumber(original, { ...annotation, text: '(1)\\bad' }), original);
  assert.equal(math.withEquationNumber(original), original);
});
