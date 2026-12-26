import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import service from '../src/main/reading-service.js';
import math from '../src/shared/reading-math.cjs';

const source = String.raw`Read the coefficient $c _ { j }$ here.

$$ B _ j = \frac { c _ { j } } { \sqrt { 1 + x _ { j } } } \alpha y \tag{7} $$`;
const question = '分母和分子各是什么？';
const request = { text: source, kind: 'clarify', question, imageReading: true, settingsSnapshot: { activeBackend: 'on_device' } };

async function answer(change = {}) {
  const calls = [], previews = [];
  const read = service.createReadingProcessor(async (_settings, _backend, _model, system, body, _language, original, _signal, _json, options) => {
    calls.push({ system, data: JSON.parse(body), original });
    const value = '{"answer":"请看式子里的分数。"}';
    options.onText?.(value);
    return value;
  });
  const { lookup } = await read({ ...request, ...change, onPreview: preview => previews.push(preview.lookup) });
  assert.equal(calls.length, 1);
  assert.equal(lookup.sourceQuote, change.text ?? source);
  assert.equal(calls[0].original, lookup.sourceQuote);
  for (const preview of previews) assert.equal(preview.sourceQuote, lookup.sourceQuote);
  return calls[0];
}

function typeset(text) {
  return math.mathRanges(text).map(({ tex, display }) => katex.renderToString(tex,
    { displayMode: display, output: 'html', throwOnError: true }));
}

test('a direct local screenshot question can omit layout spaces without editing evidence or words', async () => {
  const { data } = await answer();
  assert.equal(data.question, question);
  assert.equal(data.excerpt, String.raw`Read the coefficient $c_{j}$ here.

$$B_j=\frac{c_{j}}{\sqrt{1+x_{j}}}\alpha y\tag{7}$$`);
  assert.deepEqual(typeset(data.excerpt), typeset(source));
});

test('ordinary text, services, focus, captions and follow-ups keep their existing context', async () => {
  for (const change of [
    { imageReading: false }, { settingsSnapshot: { activeBackend: 'custom' } },
    { focus: { translation: '分数', start: 0, end: 1 } }, { captionOnly: true },
    { question: undefined },
  ]) assert.equal((await answer(change)).data.excerpt, source);
  const previous = { question: '哪个量？', answer: '分母。' };
  assert.equal((await answer({ previous })).data.英文原文, source);
  const focus = { original: true, start: 0, end: 4 };
  assert.equal((await answer({ focus })).data.英文原文, source.replace('Read', '【Read】'));
});

test('preserve literal spaces, adjacent digits and code where compaction could change meaning', async () => {
  for (const text of [
    String.raw`Read $$\frac { \text{a  b} } { 2 }$$ now.`,
    String.raw`Read $$\frac { x\ y } { 2 }$$ now.`,
    String.raw`Read $$\frac { x } { 2 } \tag{A B}$$ now.`,
    'The code is ```\n$$a = \\sqrt { x }$$\n```',
    'Read $x = y$ here.',
  ]) assert.equal((await answer({ text })).data.excerpt, text);
  const digits = (await answer({ text: String.raw`Read $$\frac { 1 2 } { 4 }$$ now.` })).data.excerpt;
  assert.equal(digits, String.raw`Read $$\frac{1 2}{4}$$ now.`);
});

test('use the same direct question for a single display in text and images, without touching other math', async () => {
  const text = 'Use this rule.\n\n$$Factor(t) = 2 Scale(t) + Offset(t)$$';
  const base = await answer({ text, imageReading: false });
  const display = await answer({ text });
  assert.deepEqual(display, base);
  const ordinary = await answer({ text: 'Read this rule.', imageReading: false });
  assert.notEqual(display.system, ordinary.system);
  for (const text of [
    'Read $y = f(x)$ with care.',
    'Use $x$ in the display.\n\n$$y = f(x)$$',
    'The rules:\n$$y = f(x)$$\n$$z = g(y)$$',
    String.raw`See $$f(x)=\begin{cases}0 & x < 1 \\ 2 & x \geq 1\end{cases}$$.`,
    'Write $$y = x +\n 1$$ here.',
  ]) assert.equal((await answer({ text })).system, (await answer({ text, imageReading: false })).system);
});

test('point checks travel only with a direct on-device question about a whole definition', async () => {
  const text = String.raw`These are the rates. $$R(t)=\begin{cases}1 & t<5\\ 4 & t>5\end{cases}$$`;
  const expected = { branches: ['t < 5 → 1', 't > 5 → 4'], points: ['t=5 → 没有适用的行', 't=0 → 第1行 → 1'] };
  for (const imageReading of [true, false]) {
    const { data } = await answer({ text, question: '五用哪个？', imageReading });
    assert.equal(data.excerpt, text);
    assert.deepEqual(data.structure, expected);
  }
  for (const change of [
    { question: undefined }, { settingsSnapshot: { activeBackend: 'custom' } },
    { focus: { original: true, start: 0, end: 5 } }, { captionOnly: true },
    { previous: { question: '之前？', answer: '看第一行。' } },
    { text: text.replace('t>5', 'z>5') },
  ]) assert.equal((await answer({ text, ...change })).data.structure, undefined);
});
