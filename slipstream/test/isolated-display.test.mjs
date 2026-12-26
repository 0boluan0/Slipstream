import test from 'node:test';
import assert from 'node:assert/strict';
import formulas from '../src/main/local-reader/formulas.js';
import math from '../src/shared/reading-math.cjs';
import { createImageReader } from '../src/main/reading-image.js';

const settingsSnapshot = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' };
const image = 'data:image/png;base64,iVBORw0KGgo=';

test('typeset exact unmarked symbols quoted in an answer without losing source offsets', () => {
  const source = String.raw`$$y=\frac{\rho pq}{\sigma r}+z_{i}$$`;
  const answer = String.raw`上面是\rho pq，下面是\sigma r。还有z_{i}`;
  const ranges = math.quotedSymbolRanges(answer, source);
  assert.deepEqual(ranges.map(part => part.tex), [String.raw`\rho pq`, String.raw`\sigma r`, 'z_{i}']);
  for (const { start, end, tex, display } of ranges) {
    assert.equal(display, false);
    assert.equal(tex, answer.slice(start, end));
  }
  for (const text of [String.raw`是\rho p`, String.raw`是\rho pq2`, String.raw`\sigma r_s`,
    String.raw`C:\sigma r`, String.raw`\\rho pq`, '`z_{i}`', '$z_{i}$', 'z_{i}ble', 'z_i', 'my_z_{i}']) {
    assert.deepEqual(math.quotedSymbolRanges(text, source), []);
  }
  assert.deepEqual(math.quotedSymbolRanges(answer, 'Example ' + source), []);
  assert.deepEqual(math.quotedSymbolRanges(answer, source + source), []);
});

test('show an unmarked TeX expression from an image without rewriting its selection offsets', () => {
  for (const text of [String.raw`Rate(t) = \frac{t}{1+|t|}`, String.raw`2^{-3} \mathrm{km}`,
    String.raw`V_{t}=\log\left(\frac{1}{1+x}\right)`, String.raw`\mathrm { L e v e l }(a) = \sqrt{a}`]) {
    assert(math.needsMathReview(text));
    assert.deepEqual(math.imageMathRanges(text), [{ start: 0, end: text.length, tex: text, display: true }]);
    assert.deepEqual(math.mathRanges(text), [], 'ordinary pasted source stays unchanged');
  }
  for (const text of [String.raw`A result: \frac{x}{2}`, String.raw`See \sqrt y`, String.raw`\text{if valid} = \sqrt{x}`,
    String.raw`$15 + \frac{x}{2}`, String.raw`r=\frac{a}{b} or p`, String.raw`a = \frac{x}{y} +`,
    String.raw`.env=.\projects\frac`, 'value_1 = 2', 'X = 2', 'Unit(x) = y']) {
    assert.deepEqual(math.imageMathRanges(text), math.mathRanges(text));
  }
});
const size = { width: 83, height: 39 };
const expression = String.raw`\operatorname { R a t e } ( x ) = 2 \ast \mathrm { S c a l e } ( x ) - x`;
const box = { x: 6, y: 5, w: 72, h: 28, latex: expression, display: true, confidence: .4, score: .4 };
const reading = { text: 'Rate(x) = 2 * Scale(x) -x', confidence: .5 };
const white = () => {
  const pixels = Buffer.alloc(size.width * size.height * 4, 255);
  pixels[(size.width * 21 + 25) * 4] = 0;
  return pixels;
};

test('one named display corroborated by both plain views keeps its operators and warning', async () => {
  const detected = { size, formulas: [box] };
  const result = formulas.agreedFunctionDisplay(reading, { ...reading }, detected, white);
  assert.equal(result.source.replace(/\s/gu, ''), '$$' + expression.replace(/\s/gu, '') + '$$');
  assert.match(result.uncertain[0], /核对/u);
  const read = createImageReader(() => assert.fail('a standalone display needs no translation'));
  const shown = await read({ image, settingsSnapshot, transcribedText: result.source, transcribedUncertain: result.uncertain });
  assert.equal(shown.translation, result.source);
  assert.deepEqual(shown.uncertain, result.uncertain);
});

test('uncorroborated names, punctuation, marked boxes and a single outside pixel keep the normal read', () => {
  const d = { size, formulas: [box] };
  const attempt = (a, b, patch, pixels) => formulas.agreedFunctionDisplay({ ...reading, text: a }, { ...reading, text: b },
    { ...d, ...patch }, pixels || white);
  const s = reading.text;
  for (const t of ['See ' + s, s + ' if x=2', s + '.', s.replace('2', '23'), s.replace('*', '+'), s.replace('Rate', 'rate'),
    s.replace('Rate', 'R ate'), s.replace('x', 'X'), s.replace('Scale', 'Sale'), s.replace('Scale', 'Scale ') + '\n(p)',
    s.replace('Scale', 'Scale_1'), s.replace('x)', 'x, y)'), s.replace('-', '+')]) {
    assert.equal(attempt(t, t), null);
    assert.equal(attempt(s, t), null);
    assert.equal(attempt(t, s), null);
  }
  for (const change of [{ display: false }, { reviewSymbol: true }, { reviewAccent: true }, { reviewEdge: true }, { confidence: .1 },
    { latex: expression.replace('2', '3') }, { latex: expression.replace('x', 'x_{0}') }, { latex: expression.replace('ast', 'times') }]) {
    assert.equal(attempt(s, s, { formulas: [{ ...box, ...change }] }), null);
  }
  assert.equal(attempt(s, s, { formulas: [box, box] }), null);
  assert.equal(attempt(s, s, { clippedBottomY: 27 }), null);
  assert.equal(attempt(s, s, {}, () => { const pixels = white(); pixels[4] = 254; return pixels; }), null);
});

test('an exact double bar and one braced subscript can be wrapped without changing any printed text', () => {
  const latex = String.raw`\operatorname{Gap}(x,y)=\left\Vert x-y\right\Vert_{s},`;
  const source = String.raw`Gap(x,y) = \|x-y\|_s,`;
  const restore = text => formulas.reconcileFormulas({ source: text, uncertain: [] },
    { formulas: [{ ...box, confidence: .88, latex }] }).source;
  assert.equal(restore(source), '$$' + source + '$$');
  for (const t of [source.replaceAll('\\|', '|'), source.replace('_s', '_S'), source.replace('_s', '^s'),
    source.replace('_s', '_ss'), source.replace('x-y', 'y-x'), source.replace(',', ' '), source.slice(0, -1)]) {
    assert.equal(restore(t), t);
  }
});

test('an uncertain bare mathematical line on the device stays literal instead of generating a verbal claim', async () => {
  for (const source of ['Fold(t) = t + shift(t)', String.raw`3^{-4} \mathrm{m} / \mathrm{km}`,
    String.raw`a = 1 - \sqrt{x}`, String.raw`\frac{a}{b}`]) {
    const uncertain = ['请核对这一行。'];
    let requests = 0;
    const run = createImageReader(async (...args) => {
      assert.equal(requests++, 0);
      args.at(-1).onLocalFormulaAreas({ ...size, boxes: [box] });
      return JSON.stringify({ source, uncertain });
    });
    const result = await run({ image, settingsSnapshot, onFormulaAreas: () => {}, onTranslationStart: () => assert.fail('no extra request') });
    assert.equal(result.text, source);
    assert.equal(result.translation, source);
    assert.deepEqual(result.uncertain, uncertain);
    assert.equal(requests, 1);
  }
});

test('an equation with even short surrounding prose still reaches translation', async () => {
  for (const source of ['Mean(x) = a or b', 'Measure(t) = t is fixed', 'Cost(x) = 2 if valid.', 'Only if x = y.',
    'Given m = 1', 'W(x) = x and y', 'Rate(x) = y\nfor x > 1', 'Estimate = 1', 'Price = 2.00',
    'Show $x$.', String.raw`N(t) = \text{if stable}`, String.raw`\frac{x}{y} is small`, 'at t = 0', 'x = 2 or 3']) {
    const run = createImageReader(async (...args) => {
      args.at(-1).onLocalFormulaAreas({ ...size, boxes: [box] });
      return JSON.stringify({ source, uncertain: ['请核对。'] });
    });
    await assert.rejects(run({ image, settingsSnapshot, onFormulaAreas: () => {}, onTranslationStart: () => { throw new Error('translate-prose'); } }), /translate-prose/u);
  }
});

test('manual correction keeps a local display literal, but a new sentence is translated', async () => {
  const corrected = { image, settingsSnapshot, transcribedSingleFormula: true, transcribedUncertain: ['请核对。'] };
  const run = createImageReader(() => assert.fail('no second pass'));
  const source = String.raw`Q = \sqrt{r}`;
  const reading = await run({ ...corrected, transcribedText: source });
  assert.equal(reading.translation, source);
  for (const extra of [{ transcribedText: 'Let ' + source }, { transcribedSingleFormula: false }, { transcribedCaption: true }]) {
    await assert.rejects(run({ ...corrected, transcribedText: source, ...extra,
      onTranslationStart: () => { throw new Error('translate-source'); } }), /translate-source/u);
  }
});
