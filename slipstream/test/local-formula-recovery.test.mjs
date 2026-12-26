import assert from 'node:assert/strict';
import test from 'node:test';
import { completeVisualReading } from '../src/main/local-reader/prose.js';
import { reconcileFormulas } from '../src/main/local-reader/formulas.js';
import math from '../src/shared/reading-math.cjs';
const { mathRanges } = math;

const before = 'Do not include the current item. For each group of 3(N-1) pairs, use';
const after = 'where the ratio is computed for all other observations.';
const plain = String.raw`L_i=-\log\frac{\exp(a_i)}{\sum_{k=1}^{2N}\exp(a_k)}`;
const typed = String.raw`L_{i}=-\operatorname{l o g}\frac{\operatorname{e x p}(a_{i})}{\sum_{k=1}^{2N}\operatorname{e x p}(a_{k})}`;
function fixture() {
  const value = { source: before + '\n' + plain + '\n(12)\n' + after, uncertain: ['3(N-1)', typed] };
  const detected = { formulas: [{ latex: '3(N-1)', display: false, confidence: .8 },
    { latex: typed, display: true, confidence: .9 }] };
  const text = before.replace('3(N-1)', '$3 ( N - 1 )$') + '\n$$' + typed + ' \\tag{12}$$\n' + after;
  const view = { text: before + ' ' + after, confidence: .98 };
  const rows = { confidence: 1, formulaOcr: { status: 'done', count: 2 },
    document: { text, spacedOperatorUnresolved: 1, formulaRegions: mathRanges(text).map(r => ({ start: r.start })) } };
  return { value, detected, rows, view };
}
const recover = ({ value, detected, view, rows }, read = async () => rows) =>
  completeVisualReading(value, view, view, detected, read);

test('use the intact local layout when visual transcription echoed every hint and left raw TeX in the text', async () => {
  const example = fixture();
  const snapshot = structuredClone(example);
  const result = await recover(example);
  assert.equal(result.source, example.rows.document.text);
  assert.match(result.uncertain.join(''), /核对/u);
  assert.deepEqual(example, snapshot);
});

test('an ordinary warning or a delimited reading must not initiate a fallback', async () => {
  for (const edit of [
    s => { s.value.uncertain = []; }, s => { s.value.uncertain[0] = '字形不清'; },
    s => { s.value.uncertain.reverse(); }, s => { s.value.source = s.rows.document.text; },
  ]) {
    const s = fixture();
    edit(s);
    const result = await recover(s, () => assert.fail('must not read again'));
    assert.ok(!result.uncertain.some(note => note.includes('补读')));
  }
});

test('reject conflicts in the display, quantities, prose, label and uncertain rows', async () => {
  for (const edit of [
    s => { s.detected.clippedBottomY = 9; }, s => { s.value.source += '\t'; },
    s => { s.value.source = s.value.source.replace('not ', ''); },
    s => { s.value.source = s.value.source.replace('3(N-1)', '3(N-2)'); },
    s => { s.value.source = s.value.source.replace('3(N-1)', '3(N+1)'); },
    s => { s.value.source = s.value.source.replace('2N', 'N'); },
    s => { s.value.source = s.value.source.replace('k=1', 'k=0'); },
    s => { s.value.source = s.value.source.replace('=-', '='); },
    s => { s.value.source = s.value.source.replace('a_k', 'a_i'); },
    s => { s.value.source = s.value.source.replace('a_i', '\\mathbf{a}_i'); },
    s => { s.value.source = s.value.source.replace('(12)', '(13)'); },
    s => { s.rows.document.text = s.rows.document.text.replace('2N', 'N'); },
    s => { s.rows.document.text = s.rows.document.text.replace('a_{k}', 'a_{i}'); },
    s => { s.rows.document.text = s.rows.document.text.replace('\\operatorname{e x p}', 'e x p'); },
    s => { s.value.source = s.value.source.replaceAll('\\exp', '\\operatorname{e x p}'); },
    s => { s.rows.document.spacedOperatorUnresolved = 2; },
    s => { s.rows.document.proseSpellingConflicts = [{ source: 'other', alternative: 'older' }]; },
    s => { s.rows.document.layoutReview = true; }, s => { s.rows.confidence = .51; },
    s => { s.rows.formulaOcr.unrenderable = 1; }, s => { s.rows.formulaOcr.count--; },
    s => { s.rows.primeReviewConflicts = ['x']; }, s => { s.rows.document.formulaRegions[1].start++; },
    s => { s.rows.document.proseSymbolConflicts = ['Z']; }, s => { s.detected.formulas[1].reviewEdge = true; },
  ]) {
    const s = fixture();
    edit(s);
    await assert.rejects(recover(s), /reading-image-math-mismatch/u, String(edit));
  }
  const aborted = new DOMException('stop', 'AbortError');
  await assert.rejects(recover(fixture(), async () => { throw aborted; }), e => e === aborted);
});

const labelled = String.raw`\operatorname { S c o r e }(t)=\frac{\mathrm{L e v e l}(t)}{1+\vert t \vert}`;
const lineText = String.raw`Score(t) = \frac{Level(t)}{1 + |t|}`;

function restore(source, options, extra) {
  return reconcileFormulas({ source, uncertain: ['先前的疑点'] },
    { formulas: [{ display: true, confidence: .82, latex: labelled, ...options }], ...extra });
}

test('wrap a matching isolated function equation but keep original characters and uncertainty', () => {
  const source = 'Keep both signs.\n\n' + lineText + '\nDo not round.';
  const result = restore(source);
  assert.equal(result.source, 'Keep both signs.\n\n$$' + lineText + '$$\nDo not round.');
  assert.equal(result.uncertain[0], '先前的疑点');
  assert.match(result.uncertain.at(-1), /核对/u);
  const product = 'Score(x, y) = 2 * Scale(x) + Offset(y)';
  const latex = String.raw`\mathrm{S c o r e}(x,y)=2\ast\operatorname{Scale}\left(x\right)+\mathrm{Offset}(y)`;
  assert.equal(restore(product, { latex }).source, '$$' + product + '$$');
});

test('a bare display must match exactly one line, including case, commands, operands and grouping', () => {
  for (const source of [
    lineText + '\n' + lineText, 'We used ' + lineText, lineText + ' in each pass.',
    '`' + lineText + '`', '$' + lineText + '$', lineText.replace('1', '10'), lineText.replace('=', '=='),
    lineText.replace('Score', 'score'), lineText.replace('Level', 'L e v e l'),
    lineText.replace('t|', 'T|'), lineText.replace('+', '-'), lineText.replace('frac', 'sqrt'),
    lineText.replace('t)', 't_1)'), lineText.replace('1', '1/2'), lineText.replace('{1 + |t|}', '{1} + |t|'),
  ]) assert.equal(restore(source).source, source);
  for (const change of [{ display: false }, { reviewSymbol: true }, { confidence: .35 },
    { reviewEdge: true }, { reviewAccent: true }]) assert.equal(restore(lineText, change).source, lineText);
  assert.equal(restore(lineText, {}, { clippedBottomY: 200 }).source, lineText);
});
