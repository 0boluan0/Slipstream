import assert from 'node:assert/strict';
import test from 'node:test';
import { agreedCaption } from '../src/main/local-reader/caption.js';
import { createImageReader } from '../src/main/reading-image.js';

const row = (text, x, y, w, h = .08) => ({ text, confidence: 1, boundingBox: { x, y, w, h } });
const labels = [row('Inputs', .1, .64, .13), row('Scores', .36, .78, .14), row('Output', .56, .57, .13)];
const caption = [row('Figure 4: Each dot is the median', .03, .18, .9), row('of five trials.', .11, .075, .42)];
const normal = () => structuredClone({ blocks: [...labels, ...caption] });
const empty = { formulas: [] };

test('matching independent readings isolate a caption without treating diagram labels as prose', () => {
  const a = normal(), b = normal();
  b.blocks.reverse();
  assert.equal(agreedCaption(a, b, empty), caption.map(r => r.text).join('\n'));
  const side = { blocks: [...labels, row('Fig. 3.2 Results', .78, .88, .21),
    row('from the first', .78, .78, .21), row('five trials.', .78, .68, .2)] };
  assert.equal(agreedCaption(side, structuredClone(side), empty), 'Fig. 3.2 Results\nfrom the first\nfive trials.');
});

test('references inside ordinary prose and ambiguous, multi-column or clipped captions retain full reading', () => {
  const cases = [
    [...caption], [row('Figure 4 shows price changes.', .05, .74, .9), ...labels],
    [row('An example.', .05, .75, .8), row('Results.', .05, .6, .8), ...caption],
    [...labels, ...caption, row('Figure 5. A second passage.', .05, .04, .6)],
    [...labels, caption[0], row('of five', .11, .07, .4)],
    [...labels, ...caption, row('Read me too.', .59, .075, .32)],
    [...labels, row('Figure 4: This contains a formula x^2.', .04, .12, .8)],
  ];
  for (const blocks of cases) assert.equal(agreedCaption({ blocks }, { blocks }, empty), null);
  for (const change of [{ confidence: .5 }, { text: 'of six trials.' }, { boundingBox: {} }, { text: null }]) {
    const b = normal();
    Object.assign(b.blocks.at(-1), change);
    assert.equal(agreedCaption(normal(), b, empty), null);
  }
  for (const detection of [null, { ...empty, clippedBottomY: 0 }, { formulas: [{ latex: 'x_i' }] }]) {
    assert.equal(agreedCaption(normal(), normal(), detection), null);
  }
});

test('only the local recognizer can limit a result to the caption, including during the first translation', async () => {
  for (const detected of [true, false]) {
    let step = 0;
    const reported = [];
    const read = createImageReader(async (...args) => {
      if (++step === 1) {
        if (detected) args.at(-1).onLocalCaption();
        return JSON.stringify({ source: 'Fig. 1: A row of five points.', uncertain: [], captionOnly: true });
      }
      const response = JSON.stringify({ translation: '图 1 中有一行五个点。', terms: [], references: [] });
      args.at(-1).onText(response);
      return response;
    });
    const response = await read({ image: 'data:image/png;base64,iVBORw0KGgo=',
      settingsSnapshot: { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' },
      onTranscription: (_text, scope) => reported.push(Boolean(scope?.captionOnly)),
      onPreview: r => reported.push(Boolean(r.captionOnly)) });
    assert.equal(Boolean(response.captionOnly), detected);
    assert.deepEqual(reported, [detected, detected]);
    assert.equal(step, 2);
  }
});

test('a caption retained for a translation retry still carries its scope without another image submission', async () => {
  let calls = 0;
  const read = createImageReader(async (...args) => {
    assert.equal(typeof args[4], 'string');
    calls++;
    return JSON.stringify({ translation: '图 1 展示了预订情况。', terms: [] });
  });
  const result = await read({ image: 'data:image/png;base64,iVBORw0KGgo=', transcribedCaption: true,
    transcribedText: 'Fig. 1: An overview of the bookings.',
    settingsSnapshot: { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' } });
  assert.equal(calls, 1);
  assert.equal(result.captionOnly, true);
});
