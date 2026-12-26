import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCardQuestion } from '../src/main/reading-clarification.js';
import { createReadingProcessor } from '../src/main/reading-service.js';
import { withReplyOption, resolveTurn } from '../src/main/reading-turn.js';

const source = 'The first batch is frozen. The second batch is live.';
const segment = { id: 2, status: 'done', source, translation: '不可作为英文依据的译文' };
const start = source.lastIndexOf('batch'), end = start + 5;
const request = { segmentId: 2, target: 'original', start, end, question: '我选的这一批还会变化吗？' };
const answer = '这一批还在实时更新。';
const marked = 'The first batch is frozen. The second 【batch】 is live.';

test('English questions identify the exact occurrence, never the translation or a supplied note', async () => {
  const seen = [];
  const task = resolveCardQuestion(segment, { ...request, text: 'forged', focus: { translation: 'forged' }, note: 'private' });
  assert.deepEqual(task, { text: source, kind: 'clarify', focus: { original: true, start, end }, question: request.question });
  const read = createReadingProcessor(async (_, backend, _model, _system, message, _lang, _source, _signal, _structured, opt) => {
    seen.push(JSON.parse(message));
    opt.onText(JSON.stringify({ answer }));
    return JSON.stringify({ answer });
  });
  const previews = [];
  for (const activeBackend of ['on_device', 'custom']) {
    const { lookup } = await read({ ...task, settingsSnapshot: { activeBackend }, onPreview: v => previews.push(v.lookup.quote) });
    assert.equal(lookup.sourceQuote, source);
    assert.equal(lookup.quote, 'batch');
  }
  assert.deepEqual(previews, ['batch', 'batch']);
  assert.deepEqual(seen, [
    { 英文原文: marked, 选中词所在句: 'The second 【batch】 is live.', 问题: request.question },
    { excerpt: source, selected: 'batch', before: source.slice(0, start), after: source.slice(end), question: request.question },
  ]);
});

test('the original selection has to be real and complete before a question is sent', async () => {
  assert.doesNotThrow(() => resolveCardQuestion(segment, { ...request, question: undefined, compose: true }));
  for (const change of [{ start: -1 }, { end: source.length + 1 }, { start: end }, { start: 3, end: 4 },
    { question: undefined }, { question: '' }, { segmentId: 0 }, { referenceSymbol: 'batch' }]) {
    assert.throws(() => resolveCardQuestion(segment, { ...request, ...change }), /reading-invalid-input/);
  }
  assert.throws(() => resolveCardQuestion({ ...segment, source: '✅😀 item' }, { ...request, start: 1, end: 2 }), /reading-invalid-input/);
  const read = createReadingProcessor(assert.fail);
  const task = resolveCardQuestion(segment, request);
  await assert.rejects(read({ ...task, question: undefined, settingsSnapshot: { activeBackend: 'on_device' } }), /reading-invalid-input/);
});

test('replies stay with the English words at this position and cannot carry private material', async () => {
  const lookup = withReplyOption({ kind: 'clarification', question: request.question, meaning: answer }, request, 3, 'on_device');
  const next = { ...request, question: '另外一批呢？', replyTo: lookup.reply.id };
  const { exchange } = resolveTurn(lookup, 'done', next, 3);
  for (const wrong of [{ start: source.indexOf('batch') }, { target: 'translation' }, { target: 'paragraph' }]) {
    assert.throws(() => resolveTurn(lookup, 'done', { ...next, ...wrong }, 3), /reading-invalid-input/);
  }
  const read = createReadingProcessor(async (_, _b, _m, _s, message) => {
    assert.deepEqual(JSON.parse(message), {
      英文原文: marked, 选中: 'batch', 上次提问: request.question, 上次回答: answer, 本次追问: next.question,
    });
    return '{"answer":"第一批已经冻结。"}';
  });
  await read({ ...resolveCardQuestion(segment, next), previous: { ...exchange, savedCard: 'private' },
    settingsSnapshot: { activeBackend: 'on_device' } });
});

test('existing brackets and formulas survive focus marking and the unmarked source remains available', async () => {
  const source = '【draft】 Given $x_1$, compare $x_1$ with zero.';
  const start = source.lastIndexOf('$x_1$');
  const task = resolveCardQuestion({ ...segment, source }, { ...request, start, end: start + 5 });
  const read = createReadingProcessor(async (_, _b, _m, _s, message) => {
    const data = JSON.parse(message);
    assert.equal(data.英文原文, '【draft】 Given $x_1$, compare ⟦$x_1$⟧ with zero.');
    return '{"answer":"这里要和零比较。"}';
  });
  assert.equal((await read({ ...task, settingsSnapshot: { activeBackend: 'on_device' } })).lookup.sourceQuote, source);
});

test('a phrase spanning two sentences keeps both, adjacent sentences stay in the complete excerpt', async () => {
  const source = 'First. One two. Three four. Last.';
  const start = source.indexOf('two'), end = source.indexOf(' four');
  const task = resolveCardQuestion({ ...segment, source }, { ...request, start, end });
  const read = createReadingProcessor(async (_, _b, _m, _s, message) => {
    const data = JSON.parse(message);
    assert.equal(data.英文原文, 'First. One 【two. Three】 four. Last.');
    assert.equal(data.选中词所在句, 'One 【two. Three】 four.');
    return '{"answer":"这里跨了两句话。"}';
  });
  await read({ ...task, settingsSnapshot: { activeBackend: 'on_device' } });
});
