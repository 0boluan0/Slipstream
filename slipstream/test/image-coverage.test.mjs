import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileFormulas } from '../src/main/local-reader/formulas.js';
import { recoverMissingLines } from '../src/main/local-reader/prose.js';

const text = 'The final count excludes late arrivals. Add the remaining scores and divide by ten.';
const a = { text };
const b = { text: text.replace('remaining', 'remainlng') };
const detected = { formulas: [{ latex: 'v=2' }] };
const preview = { source: '$v=2$', uncertain: [] };
const rows = { document: { text: text + '\n$$v=2$$', layoutReview: false },
  formulaOcr: { status: 'done', count: 1 }, confidence: 1 };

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
