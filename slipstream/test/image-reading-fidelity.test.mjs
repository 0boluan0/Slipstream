import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createImageReader } from '../src/main/reading-image.js';
import { reconcileFormulas } from '../src/main/local-reader/formulas.js';

const settingsSnapshot = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' };
const image = 'data:image/png;base64,iVBORw0KGgo=';

test('an unbound image costs only a translation after transcription, a paper can still extract definitions', async () => {
  const calls = [];
  const read = createImageReader(async (...args) => {
    calls.push(args.at(-1).withReferences);
    return JSON.stringify({ translation: '该规则只适用一次。', terms: [], references: [] });
  });
  for (const withReferences of [false, true]) {
    const result = await read({ image, settingsSnapshot, transcribedText: 'This rule applies once.', withReferences });
    assert.equal(result.translation, '该规则只适用一次。');
  }
  assert.deepEqual(calls, [false, true]);
});

test('empty structured placeholders never become the source of a successful image translation', async () => {
  for (const source of ['[]', ' [ ] ', '{}', '""', '[ ]\n[ ]']) {
    let calls = 0;
    const read = createImageReader(async () => {
      calls++;
      return JSON.stringify({ source, uncertain: [], translation: '错误内容', terms: [] });
    });
    await assert.rejects(read({ image, settingsSnapshot,
      onTranscription: () => assert.fail('an empty source must not be published'),
      onPreview: () => assert.fail('an empty source must not be streamed'),
    }), /reading-image-no-text/u);
    assert.equal(calls, 1);
  }
  const symbol = '$\\varnothing$';
  const read = createImageReader(async () => JSON.stringify({ source: symbol, uncertain: [] }));
  assert.equal((await read({ image, settingsSnapshot })).translation, symbol);
});

test('two repeated, separately recognized formulas receive both missing delimiters', () => {
  const input = { source: 'Hold H_{2} fixed. Add H_{2} and $V$.', uncertain: [] };
  const formula = { latex: 'H _ { 2 }', confidence: .95 };
  const value = reconcileFormulas(input, { formulas: [formula, formula] });
  assert.equal(value.source, 'Hold $H_{2}$ fixed. Add $H_{2}$ and $V$.');
  assert.deepEqual(value.uncertain, []);
  const partial = { ...input, source: 'Compare $H_{2}$ against H_{2} then H_{2}.' };
  const mixed = reconcileFormulas(partial, { formulas: [formula, formula, formula] });
  assert.equal(mixed.source, 'Compare $H_{2}$ against $H_{2}$ then $H_{2}$.');
  assert.deepEqual(mixed.uncertain, []);
  for (const formulas of [[formula], [formula, formula, formula],
    [formula, { ...formula, display: true }], [formula, { ...formula, reviewSymbol: true }]]) {
    const result = reconcileFormulas(input, { formulas });
    assert.equal(result.source, input.source, 'uncertain count, role or glyphs must not pick positions arbitrarily');
    assert.ok(result.uncertain.length);
  }
});

test('matching respects token identities, overlapping patterns and complete word boundaries', () => {
  const check = (source, latex) => reconcileFormulas({ source, uncertain: [] },
    { formulas: latex.map(item => ({ latex: item, confidence: .95 })) });
  const latex = '\\mathbf { C } _ { \\mathrm { s t a t } } ( g )';
  const source = 'Let ' + latex + ' be fixed. Compare against ' + latex + '.';
  const result = check(source, [latex, latex]);
  assert.equal(result.source, 'Let $' + latex + '$ be fixed. Compare against $' + latex + '$.');
  assert.deepEqual(result.uncertain, []);
  for (const s of ['wordH_{2}', 'H_{2}m', 'H_{2}_1', 'H_{3}', '$H_{2}$']) {
    assert.equal(check(s, ['H_{2}']).source, s);
  }
  const ambiguous = check('See a+a+a below.', ['a+a', 'a+a']);
  assert.equal(ambiguous.source, 'See a+a+a below.');
  assert.ok(ambiguous.uncertain.length);
});
