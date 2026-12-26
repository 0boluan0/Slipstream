import test from 'node:test';
import assert from 'node:assert/strict';
import { positionedPassage } from '../src/main/local-reader/prose.js';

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
