import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileFormulas } from '../src/main/local-reader/formulas.js';
import prose from '../src/main/local-reader/prose.js';
const { recoverMissingLines, positionedPassage } = prose;

const text = 'The final count excludes late arrivals. Add the remaining scores and divide by ten.';
const a = { text };
const b = { text: text.replace('remaining', 'remainlng') };
const detected = { formulas: [{ latex: 'v=2' }] };
const preview = { source: '$v=2$', uncertain: [] };
const rows = { document: { text: text + '\n$$v=2$$', layoutReview: false },
  formulaOcr: { status: 'done', count: 1 }, confidence: 1 };

function displaySelection() {
  const line = 'If the window does not open, retry after 15 seconds using the following limit.';
  const captured = { text: line + '\nv 2', confidence: .93 };
  const detector = { size: { width: 500, height: 128 }, formulas: [
    { latex: 'v=2', display: true, confidence: .8, x: 174, y: 68, w: 136, h: 32 },
  ] };
  const document = { text: line + '\n$$v=2$$', formulaCount: 1, formulaRegions: [{ start: line.length + 1 }] };
  return { plain: captured, edge: { ...captured }, detector, positioned: { ...structuredClone(rows), document } };
}

test('strong display equations keep their exact positions and a reminder to check the pixels', async () => {
  const { plain, edge, detector, positioned } = displaySelection();
  const result = await positionedPassage(plain, edge, detector, async () => positioned);
  assert.equal(result.source, positioned.document.text);
  assert.match(result.uncertain[0], /核对/u);
  assert.equal(await positionedPassage(plain, edge, detector, async () => { throw Error('unavailable'); }), null);
  const abort = new DOMException('stopped', 'AbortError');
  await assert.rejects(positionedPassage(plain, edge, detector, async () => { throw abort; }), error => error === abort);
});

test('inline, isolated, cropped or doubtful equations do not pay for a new layout pass', async () => {
  for (const edit of [
    d => d.formulas[0].display = false, d => d.formulas[0].latex = 'w', d => d.formulas[0].confidence = .12,
    d => d.clippedBottomY = 0, d => d.formulas[0].x = 0, d => d.formulas[0].y = 120,
    d => d.formulas[0].reviewEdge = true, d => d.formulas = [],
  ]) {
    const { plain, edge, detector } = displaySelection();
    edit(detector);
    let calls = 0;
    assert.equal(await positionedPassage(plain, edge, detector, async () => { calls++; }), null);
    assert.equal(calls, 0);
  }
  const { plain, detector } = displaySelection();
  assert.equal(await positionedPassage(plain, { text: 'Short label', confidence: 1 }, detector, async () => rows), null);
});

test('incomplete, reordered or contradictory prose and lost regions fall back to visual reading', async () => {
  for (const edit of [
    s => s.plain.text = s.plain.text.replace('15', '16'),
    s => s.edge.text = s.edge.text.replace('window does', 'does window'),
    s => { for (const t of [s.plain, s.edge]) t.text = t.text.replace('not', 'not always'); },
    s => s.positioned.primeReviewConflicts = ['symbol'],
    s => s.positioned.referenceReviewConflicts = ['digit'],
    s => s.positioned.confidence = .9,
    s => s.positioned.formulaOcr.count = 0,
    s => s.positioned.formulaOcr.unrenderable = 1,
    s => s.positioned.document.layoutReview = true,
    s => s.positioned.document.spacedOperatorUnresolved = true,
    s => s.positioned.document.proseOrderUnresolved = true,
    s => s.positioned.document.formulaRegions[0].start++,
    s => s.positioned.document.proseSpellingConflicts = [{ source: 'limit', alternative: 'unit' }],
  ]) {
    const sample = displaySelection();
    edit(sample);
    const { plain, edge, detector, positioned } = sample;
    assert.equal(await positionedPassage(plain, edge, detector, async () => positioned), null);
  }
});

test('two agreeing views still need every occurrence of a negation, condition or quantity', async () => {
  for (const [before, after] of [
    ['If the window', 'If the window'],
    ['does not open, do not retry', 'does not open, do retry'],
    ['If the signal is steady and if safe', 'If the signal is steady and safe'],
    ['use 15 trials of 15 seconds', 'use 15 trials of seconds'],
    ['a rate of 0.3 percent', 'a rate of percent'],
  ]) {
    const { plain, edge, detector, positioned } = displaySelection();
    plain.text = edge.text = before + ' ' + plain.text;
    const doc = positioned.document;
    doc.text = after + ' ' + doc.text;
    doc.formulaRegions[0].start = doc.text.indexOf('$$');
    const reading = await positionedPassage(plain, edge, detector, async () => positioned);
    assert.equal(reading?.source || null, before === after ? doc.text : null, before);
  }
});

test('recover extensive missing prose, with an explicit warning even when local rows agree', async () => {
  for (const source of ['[]', 'The final count.', '$v=2$']) {
    const recovered = await recoverMissingLines({ ...preview, source }, a, b, detected, async () => rows);
    assert.equal(recovered.source, rows.document.text);
    assert.match(recovered.uncertain[0], /补读/u);
  }
});

test('a short label, a formula on its own and an intact passage never trigger a second read', async () => {
  const fail = () => assert.fail('must not re-read');
  const passage = { ...preview, source: text.replace('scores', 'values') };
  const label = { text: 'Estimated score per round' };
  for (const [printed, left, right] of [[passage, a, b], [preview, label, label],
    [preview, a, label], [preview, null, b], [preview, a, null]]) {
    assert.equal(await recoverMissingLines(printed, left, right, detected, fail), printed);
  }
});

test('a botched re-read, lost formula, conflicting layout or cancellation cannot become a finished card', async () => {
  for (const result of [null, { ...rows, confidence: .3 }, { ...rows, document: { text } },
    { ...rows, document: { ...rows.document, layoutReview: true } },
    { ...rows, document: { ...rows.document, text: 'Tiny $$v=2$$' } },
    { ...rows, formulaOcr: { status: 'failed' } },
    { ...rows, formulaOcr: { ...rows.formulaOcr, clippedBottom: true } }]) {
    await assert.rejects(recoverMissingLines(preview, a, b, detected, async () => result), /reading-image-no-text/u);
  }
  const error = new DOMException('cancelled', 'AbortError');
  await assert.rejects(recoverMissingLines(preview, a, b, detected, async () => { throw error; }), e => e === error);
});

test('a simple printed subscript stays intact when OCR grouped or named the font, without losing the warning', () => {
  const detector = { formulas: [{ latex: '\\mathrm { T _ { a } }', confidence: .98 }] };
  const result = reconcileFormulas({ source: 'Fix T_a before continuing.', uncertain: [] }, detector);
  assert.equal(result.source, 'Fix $T_a$ before continuing.');
  assert.ok(result.uncertain.length);
  for (const source of ['T_A.', 'WT_a.', 'T_ab.', 'T_a and T_a.', 'This $T_a$ remains.', 'T_a^{2}.']) {
    assert.equal(reconcileFormulas({ source, uncertain: [] }, detector).source, source);
  }
});
