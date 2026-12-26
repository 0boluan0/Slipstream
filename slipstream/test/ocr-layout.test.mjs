import test from 'node:test';
import assert from 'node:assert/strict';
import { positionedPassage, completeVisualReading } from '../src/main/local-reader/prose.js';

// These bounds describe the same pixels in opposite vertical coordinates.
function line(text, x, top, w = .85) {
  const boundingBox = { x, y: 1 - top - .08, w, h: .08 };
  return { text, confidence: 1, boundingBox, characters: Array.from(text).map((text, i, all) => ({
    text, boundingBox: { ...boundingBox, x: x + w * i / all.length, w: w / all.length },
  })) };
}
function selection() {
  const before = 'Measurements above this level do not change the result. Keep the original signal,';
  const after = 'then repeat the measurement in the following window after exactly 12 seconds.';
  const view = spelling => {
    const blocks = [line(before, .05, .05), line(spelling + ' = exp(t)', .32, .38, .29),
      line('(12)', .91, .39, .06), line('then repeat the measure-', .05, .63),
      line(after.slice('then repeat the measure'.length), .05, .80)];
    return { text: blocks.map(row => row.text).join('\n'), blocks, confidence: 1, spellJoinCandidates: ['measurement'] };
  };
  const latex = String.raw`a_b=\exp(t) \tag{12}`;
  const doc = { text: before + '\n$$' + latex + '$$\n' + after,
    formulaRegions: [{ start: before.length + 1, x: .30, y: .35, w: .35, h: .16 }],
    proseSpellingConflicts: [{ source: 'ab', alternative: 'aB' }] };
  const detector = { size: { width: 700, height: 350 }, formulas: [
    { x: 210, y: 122, w: 245, h: 56, display: true, confidence: .91, latex },
  ] };
  const result = { document: doc, formulaOcr: { status: 'done', count: 1 }, confidence: 1 };
  return { a: view('ab'), b: view('aB'), doc, detector, result };
}
const read = ({ a, b, detector, result }) => positionedPassage(a, b, detector, async () => result);

test('separate in-formula letter disagreements from complete prose and keep the equation and warning intact', async () => {
  const sample = selection();
  const result = await read(sample);
  assert.equal(result?.source, sample.doc.text);
  assert.match(result.uncertain[0], /核对/u);
});

test('geometric agreement cannot excuse missing words, duplicate numbers, a false label or unlocated conflicts', async () => {
  for (const change of [
    s => { s.doc.text = s.doc.text.replace('original', 'early'); },
    s => { s.doc.text = s.doc.text.replace('exactly 12', 'exactly 12 12'); },
    s => { s.doc.text = s.doc.text.replace('not change', 'change'); s.doc.formulaRegions[0].start -= 4; },
    s => { s.doc.text = s.doc.text.replace('seconds', 'Seconds'); },
    s => { s.a.spellJoinCandidates = []; },
    s => { s.a.blocks[1].characters = []; },
    s => { s.b.blocks[2] = line('(13)', .91, .39, .06); },
    s => { s.b.blocks[2] = line('(12)', .91, .12, .06); },
    s => { s.a.blocks[2].confidence = .6; },
    s => { s.a.blocks[1] = line('ab = not(t)', .32, .38, .29); },
    s => { s.doc.formulaRegions[0].x = .68; },
    s => { s.doc.formulaRegions[0].h = -1; },
    s => { s.a.blocks[1].characters[0].boundingBox.h = NaN; },
    s => { s.a.blocks[1].characters[0].text = 's'; },
    s => { s.b.blocks.push(line('(12)', .91, .39, .06)); },
    s => { s.doc.proseSpellingConflicts.push({ source: 'signal', alternative: 'signel' }); },
    s => { s.doc.proseSpellingConflicts[0].alternative = 'xy'; },
  ]) {
    const sample = selection();
    change(sample);
    for (const a of [sample.a, sample.b]) a.text = a.blocks.map(row => row.text).join('\n');
    assert.equal(await read(sample), null, String(change));
  }
});

function namedDisplay({ indexed = false } = {}) {
  const before = 'Reset the signal only after each recorded sample.';
  const tex = indexed
    ? String.raw`D ( t ) = \operatorname* { m a x } ( m _ { j } - q _ { j } + \mathrm { s c a l e }, 0 )`
    : String.raw`\mathrm { S h i f t }(t)=t \ast \operatorname { G a i n }(\mathrm { L e v e l }(t))`;
  const formula = indexed ? 'D(t) = max(mj - Qj + scale, 0)' : 'Shift(t) = t * Gain(Level(t))';
  const view = () => {
    const blocks = [line(before, .05, .05), line(formula, .22, .45, .5)];
    return { text: blocks.map(row => row.text).join('\n'), blocks, confidence: .88 };
  };
  const doc = { text: before + '\n\n$$' + tex + '$$',
    formulaRegions: [{ start: before.length + 2, x: .20, y: .4, w: .55, h: .2 }] };
  const detector = { size: { width: 1000, height: 600 }, formulas: [
    { x: 200, y: 240, w: 550, h: 120, display: true, confidence: .81, latex: tex },
  ] };
  const result = { document: doc, formulaOcr: { status: 'done', count: 1 }, confidence: 1 };
  return { a: view(), b: view(), doc, detector, result, formula, value: { source: '$$' + tex + '$$', uncertain: [] } };
}

function revise(view, row, text) {
  view.blocks[row] = row === 0 ? line(text, .05, .05) : line(text, .22, .45, .5);
  view.text = view.blocks.map(b => b.text).join('\n');
}

test('printed names in a complete display do not count as missing words outside the formula', async () => {
  const s = namedDisplay();
  const answer = await read(s);
  assert.equal(answer?.source, s.doc.text);
  assert.match(answer.uncertain[0], /核对/u);
});

test('touching commands still represent distinct printed symbols', async () => {
  const s = namedDisplay();
  const f = s.detector.formulas[0];
  const compact = f.latex.replace('\\ast \\operatorname { G', '\\ast\\operatorname{G');
  s.doc.text = s.doc.text.replace(f.latex, compact);
  f.latex = compact;
  assert.equal((await read(s))?.source, s.doc.text);
});

test('read the entire expression and the exact surrounding sentence from both views', async () => {
  for (const change of [
    s => revise(s.b, 1, s.formula.replace('*', '+')),
    s => revise(s.a, 1, s.formula.replace('t *', 'T *')),
    s => revise(s.a, 1, s.formula.replace('Gain', 'gain')),
    s => revise(s.b, 1, s.formula.replace('Level', 'Other')),
    s => revise(s.b, 1, s.formula.replace('t *', '7 *')),
    s => revise(s.a, 0, s.a.blocks[0].text.replace('only', 'not only')),
    s => revise(s.a, 0, s.a.blocks[0].text.replace('after', 'before')),
    s => { s.doc.formulaRegions[0].w /= 2; },
    s => { s.a.blocks[0].characters = []; },
    s => { s.detector.formulas[0].reviewSymbol = true; },
    s => { s.detector.formulas[0].latex = s.detector.formulas[0].latex.replace('ast', 'times'); },
    s => { s.doc.proseSpellingConflicts = [{ source: 'signal', alternative: 'single' }]; },
    s => { s.result.formulaOcr.uncertain = 1; },
    s => { s.result.confidence = .95; },
  ]) {
    const s = namedDisplay();
    change(s);
    assert.equal(await read(s), null, String(change));
  }
});

const complete = s => completeVisualReading(s.value, s.a, s.b, s.detector, async () => s.result);

test('a case disagreement near an index needs a corroborating whole formula and a visible warning', async () => {
  const s = namedDisplay({ indexed: true });
  assert.equal(await read(s), null);
  const result = await complete(s);
  assert.equal(result.source, s.doc.text);
  assert.match(result.uncertain[0], /大小写/u);
  for (const change of [
    s => { s.value.source = s.value.source.replace('q _', 'Q _'); },
    s => { s.value.source = s.value.source.replace('m _', 'n _'); },
    s => { s.value.source = s.value.source.replace('+', '-'); },
    s => { s.value.source = 'Lost. ' + s.value.source; },
    s => { s.value.uncertain = ['review']; },
    s => { s.detector.formulas[0].reviewEdge = true; },
    s => { s.detector.formulas[0].confidence = .61; },
    s => { s.detector.formulas[0].y = 0; },
    s => { s.doc.spacedOperatorUnresolved = 1; },
    s => revise(s.a, 1, s.formula.replace('0', '1')),
    s => revise(s.b, 1, s.formula.replace('-', '+')),
    s => { for (const v of [s.a, s.b]) revise(v, 1, s.formula.replace('Qj', 'rj')); },
    s => { for (const v of [s.a, s.b]) revise(v, 1, s.formula.replace('D(t)', 'd(t)')); },
    s => revise(s.a, 0, 'Do not reset the signal after each recorded sample.'),
  ]) {
    const sample = namedDisplay({ indexed: true });
    change(sample);
    await assert.rejects(complete(sample), /reading-image-no-text/u, String(change));
  }
});

function shortIntro() {
  const s = namedDisplay();
  const first = 'Do not count 12 twice.';
  const text = 'g(t) = t + 1';
  for (const view of [s.a, s.b]) {
    revise(view, 0, first);
    revise(view, 1, text);
  }
  s.detector.formulas[0].latex = text;
  s.value.source = '$$' + text + '$$';
  s.doc.text = first + '\n\n' + s.value.source;
  s.doc.formulaRegions[0].start = first.length + 2;
  return s;
}

test('a whole short instruction can be recovered outside a matching isolated formula', async () => {
  const s = shortIntro();
  assert.equal(await read(s), null);
  const recovered = await complete(s);
  assert.equal(recovered.source, s.doc.text);
  assert.match(recovered.uncertain[0], /核对/u);
});

test('never silently borrow a different formula or instruction for a short excerpt', async () => {
  for (const change of [
    s => { revise(s.b, 0, 'Do count 12 twice.'); },
    s => { revise(s.a, 0, 'Do not count 21 twice.'); },
    s => { revise(s.b, 0, 'Do not count 12 twice?'); },
    s => { revise(s.a, 1, 'not g(t) = t + 1'); },
    s => { s.value.source = s.value.source.replace('+', '-'); },
    s => { s.doc.text = s.doc.text.replace('+', '-'); },
    s => { s.doc.formulaRegions[0].y = .05; },
    s => { s.result.confidence = .87; },
    s => { s.detector.formulas[0].reviewSymbol = true; },
    s => { s.result.formulaOcr.uncertain = 1; },
    s => { s.doc.spacedOperatorUnresolved = 1; },
    s => { s.value.source = 'Check this. ' + s.value.source; },
    s => { s.value.uncertain = ['not sure']; },
  ]) {
    const sample = shortIntro();
    change(sample);
    assert.equal((await complete(sample)).source, sample.value.source, String(change));
  }
});

function mathFirst() {
  const s = shortIntro();
  s.a.blocks = [line('g(t)=', .25, .44, .15), line('t+1', .45, .44, .18), s.a.blocks[0]];
  s.a.text = s.a.blocks.map(b => b.text).join('\n');
  s.a.confidence = .65;
  return s;
}

test('an intact instruction above the display can be read after out-of-order math blocks', async () => {
  const s = mathFirst();
  assert.equal((await complete(s)).source, s.doc.text);
  for (const change of [
    t => { t.a.blocks.at(-1).confidence = .57; },
    t => { t.b.blocks[0].confidence = .64; },
    t => { t.a.blocks[2] = line(t.a.blocks[2].text, .05, .50); },
    t => { t.a.text = t.a.text.replace('not ', ''); },
    t => { t.b.blocks[0] = line(t.b.blocks[0].text, .05, .7); },
    t => { t.a.blocks[0].characters[0].boundingBox.x = .05; },
  ]) {
    const sample = mathFirst();
    change(sample);
    assert.equal((await complete(sample)).source, sample.value.source, String(change));
  }
});

test('a supplementary row check must not lose the formula or swallow cancellation', async () => {
  const s = shortIntro();
  const fail = error => completeVisualReading(s.value, s.a, s.b, s.detector, async () => { throw error; });
  const result = await fail(new Error('row engine unavailable'));
  assert.equal(result.source, s.value.source);
  assert.match(result.uncertain[0], /核对/u);
  await assert.rejects(fail(new DOMException('stop', 'AbortError')), { name: 'AbortError' });
});
