import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createImageReader } from '../src/main/reading-image.js';
import formulas from '../src/main/local-reader/formulas.js';
const { reconcileFormulas, formulaAreas } = formulas;

const settingsSnapshot = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' };
const image = 'data:image/png;base64,iVBORw0KGgo=';

test('local display images translate a single masked copy, keeping the original available for definitions', async () => {
  const original = 'For this group, $b$ is fixed.\n$$a_i = b + c_i$$';
  const masked = 'For this group, [[SLIPSTREAM_MATH_0]] is fixed.\n[[SLIPSTREAM_MATH_1]]';
  const calls = [];
  const read = createImageReader(async (...args) => {
    calls.push(JSON.parse(args[4]));
    return JSON.stringify({ translation: '对本组，[[SLIPSTREAM_MATH_0]] 固定。\n[[SLIPSTREAM_MATH_1]]',
      terms: [], references: [] });
  });
  for (const withReferences of [false, true]) {
    const result = await read({ image, settingsSnapshot, withReferences, transcribedText: original });
    assert.equal(result.text, original);
    assert.equal(result.translation, '对本组，$b$ 固定。\n$$a_i = b + c_i$$');
  }
  assert.deepEqual(calls, [{ excerpt: masked }, { excerpt: original, translationExcerpt: masked }]);
});

test('reversed symbols in a local display image cannot enter previews or survive a failed retry', async () => {
  let attempts = 0;
  const read = createImageReader(async (...args) => {
    attempts++;
    const response = JSON.stringify({ translation: '当前值为 [[SLIPSTREAM_MATH_1]]。上一项为 [[SLIPSTREAM_MATH_0]]。', terms: [] });
    args.at(-1).onText?.(response);
    return response;
  });
  await assert.rejects(read({ image, settingsSnapshot, withReferences: false,
    transcribedText: 'The current value is $$a=12$$. The previous value is $$a=11$$.',
    onPreview: () => assert.fail('unexpected formula order'),
  }), /reading-image-math-mismatch/u);
  assert.equal(attempts, 2);
});

test('retry a single missing inline expression with local context, leaving the display out of the retry', async () => {
  const source = 'The $s$ normalized signal uses $p$ as a scale.\n$$r(t) = s p$$';
  const [a, b, c] = [0, 1, 2].map(i => '[[SLIPSTREAM_MATH_' + i + ']]');
  const masked = 'The ' + a + ' normalized signal uses ' + b + ' as a scale.\n' + c;
  const missing = '归一化信号使用 ' + b + ' 作为缩放系数。\n' + c;
  const fixed = '经 ' + a + ' 归一化的信号使用 ' + b + ' 作为缩放系数。\n' + c;
  const translated = '经 $s$ 归一化的信号使用 $p$ 作为缩放系数。\n$$r(t) = s p$$';
  for (const [first, repair, useContext, succeeds] of [
    [missing, fixed, true, true], [missing, missing, true, false],
    [missing, fixed.replace(a, b), true, false],
    [missing, b + a + c, true, false],
    [a + b, fixed, false, true], [b + b, fixed, false, true],
    [c + a, fixed, false, true], [c, fixed, false, true],
  ]) {
    const calls = [];
    const read = createImageReader(async (...args) => {
      calls.push(JSON.parse(args[4]));
      return JSON.stringify({ translation: calls.length === 1 ? first : repair, terms: [] });
    });
    const work = read({ image, settingsSnapshot, withReferences: false, transcribedText: source });
    if (succeeds) assert.equal((await work).translation, translated);
    else await assert.rejects(work, /reading-image-math-mismatch/u);
    assert.deepEqual(calls, [{ excerpt: masked },
      { ...(useContext ? { inline: [[a, 's'], [b, 'p']] } : {}), excerpt: masked }]);
  }
});

test('the local inline retry list never accompanies a remote or reference-extraction request', async () => {
  for (const [activeBackend, withReferences] of [['openai', false], ['on_device', true]]) {
    const sent = [];
    const read = createImageReader(async (...args) => {
      sent.push(JSON.parse(args[4]));
      return JSON.stringify({ translation: '读数如下。\n[[SLIPSTREAM_MATH_1]]', terms: [], references: [] });
    });
    await assert.rejects(read({ image, settingsSnapshot: { ...settingsSnapshot, activeBackend }, withReferences,
      transcribedText: 'The $p$ rate follows.\n$$z=p$$' }), /reading-image-math-mismatch/u);
    assert.equal(sent.length, 2);
    assert.deepEqual(Object.keys(sent[1]), ['excerpt']);
  }
});

test('local prose can move intact inline terms within a sentence but not across sentences or display equations', async () => {
  const transcribedText = 'Find $u$ that minimizes $L(u)$. Use $v$ only here.\n$$u = v - w$$';
  const token = i => '[[SLIPSTREAM_MATH_' + i + ']]';
  const read = order => createImageReader(async () => {
    const [a, b, c, d] = order.map(token);
    return JSON.stringify({ translation: '找出使 ' + a + ' 最小的 ' + b + '。只在这里用 ' + c + '。\n' + d, terms: [] });
  })({ image, settingsSnapshot, withReferences: false, transcribedText });
  assert.equal((await read([1, 0, 2, 3])).translation, '找出使 $L(u)$ 最小的 $u$。只在这里用 $v$。\n$$u = v - w$$');
  for (const bad of [[2, 0, 1, 3], [3, 1, 2, 0], [0, 0, 2, 3], [0, 1, 2, 8]]) {
    await assert.rejects(read(bad), /reading-image-math-mismatch/u);
  }
});

test('formula close-ups keep only bounded local coordinates in reading order', () => {
  const size = { width: 800, height: 300 };
  const first = { x: 100, y: 16, w: 45, h: 27 };
  const second = { x: 248, y: 15, w: 51, h: 29 };
  const third = { x: 32, y: 200, w: 466, h: 100 };
  const regions = formulaAreas({ size, formulas: [
    third, second, { ...first, latex: 'untrusted', score: .76 }, first,
    { ...first, x: NaN }, { ...first, y: -14 }, { ...first, w: 0 }, { ...third, h: 101 },
  ] });
  assert.deepEqual(regions, { ...size, boxes: [first, second, third] });
  assert.equal(formulaAreas({ size, formulas: [] }), null);
  assert.equal(formulaAreas({ size: { width: 0, height: 300 }, formulas: [third] }), null);
});

test('only the device detector can report original pixels before an uncertain translation', async () => {
  const events = [];
  const detected = { width: 106, height: 36, boxes: [{ x: 10, y: 4, w: 76, h: 25 }] };
  const read = createImageReader(async (...args) => {
    if (Array.isArray(args[4])) {
      args.at(-1).onLocalFormulaAreas(detected);
      return JSON.stringify({ source: 'This value is positive.', uncertain: ['请核对'], formulaAreas: { bogus: true } });
    }
    events.push('translation');
    return JSON.stringify({ translation: '该值为正。', terms: [] });
  });
  const result = await read({ image, settingsSnapshot,
    onFormulaAreas: value => events.push(value), onTranslationStart: () => events.push('started'),
    onTranscription: () => assert.fail('an uncertain reading cannot become a reusable draft'),
    onPreview: () => assert.fail('do not bypass the uncertainty guard'),
  });
  assert.deepEqual(events, [detected, 'started', 'translation']);
  assert.equal(result.formulaAreas, undefined);
  assert.deepEqual(result.uncertain, ['请核对']);
});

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

test('an image heading followed by one equation keeps the full expression out of the local translation request', async () => {
  const original = 'Mean displacement: \\(d = \\frac{u+v}{2} t\\)';
  const token = '[[SLIPSTREAM_MATH_0]]';
  const masked = 'Mean displacement: ' + token;
  const calls = [], previews = [];
  const read = createImageReader(async (...args) => {
    calls.push(JSON.parse(args[4]));
    const raw = JSON.stringify({ translation: '平均位移：' + token, terms: [], references: [] });
    args[9].onText?.(raw);
    return raw;
  });
  for (const [activeBackend, withReferences] of [['on_device', false], ['on_device', true], ['openai', false]]) {
    const result = await read({ image, settingsSnapshot: { ...settingsSnapshot, activeBackend },
      withReferences, transcribedText: original, onPreview: part => previews.push(part.translation) });
    assert.equal(result.text, original);
    assert.equal(result.translation, '平均位移：\\(d = \\frac{u+v}{2} t\\)');
  }
  assert.ok(previews.includes('平均位移：\\(d = \\frac{u+v}{2} t\\)'));
  assert.deepEqual(calls, [{ excerpt: masked }, ...Array(2).fill({ excerpt: original, translationExcerpt: masked })]);
});

test('sentence context and unqualified symbols remain visible to the local model', async () => {
  for (const original of [
    'Use \\(d = vt\\) for this step.', 'Compare rates: \\(d = vt\\) and \\(v = d/t\\)',
    'One property: \\(d = vt\\) holds here.', 'The result is \\(d = vt\\)', 'Current variable: $d$',
    'Take the first reading. Then compute: \\(d = vt\\)',
  ]) {
    let excerpt;
    const read = createImageReader(async (...args) => {
      const sentence = JSON.parse(args[4]);
      excerpt = sentence.excerpt;
      return JSON.stringify({ translation: '示例 ' + (sentence.translationExcerpt || excerpt), terms: [] });
    });
    await read({ image, settingsSnapshot, withReferences: false, transcribedText: original });
    assert.equal(excerpt, original);
  }
});

test('a rewritten equation after a heading cannot leak to a preview or replace the user’s original', async () => {
  const original = 'Final balance: \\(B = a-c\\)';
  const calls = [], previews = [];
  const read = createImageReader(async (...args) => {
    calls.push(JSON.parse(args[4]));
    const raw = JSON.stringify({ translation: '期末余额：\\(B = a+c\\)', terms: [] });
    args[9].onText?.(raw);
    return raw;
  });
  await assert.rejects(read({ image, settingsSnapshot, withReferences: false, transcribedText: original,
    onPreview: part => previews.push(part.translation) }), /reading-image-math-mismatch/);
  assert.deepEqual(previews, []);
  assert.deepEqual(calls, Array(2).fill({ excerpt: 'Final balance: [[SLIPSTREAM_MATH_0]]' }));
});
