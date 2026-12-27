import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadingProcessor } from '../src/main/reading-service.js';
import entryKind from '../src/shared/reading-entry.cjs';
import { isolatedGloss } from '../src/main/local-reader/gloss.js';

test('only an isolated word or a short unqualified expression reads as an entry', () => {
  assert.equal(entryKind('contrast'), 'word');
  assert.equal(entryKind('cross-validation'), 'word');
  assert.equal(entryKind('visual contrast'), 'phrase');
  assert.equal(entryKind('short-term memory capacity'), 'phrase');
  for (const source of ['not permitted', 'must restart', 'more expensive', 'few people', 'less often', 'only here',
    'without charge', 'when available', 'always required', 'did fail', 'they disagree', 'this file', 'turn it off',
    'significant?', 'CoV', 'how soon', 'can wait', 'three days', 'nearly all', 'first class', 'up to four', 'over limit',
    'half price', 'greater than', 'visual\ncontrast', 'degree 2', 'x', 'a + b', 'and', 'new $x$', '标题', '\\alpha',
    'longer than an entry', 'multiple   spaces', 'one-line symbol.', null, 123]) {
    assert.equal(entryKind(source), '', String(source));
  }
});

test('only a whole on-device translation asks for general senses, never a partial segment or a lookup', async () => {
  const calls = [];
  const process = createReadingProcessor(async (...args) => {
    calls.push(args[9]);
    return JSON.stringify({ translation: '方向', terms: [], references: [] });
  });
  const input = { text: 'direction', withTerms: true, settingsSnapshot: { activeBackend: 'on_device' } };
  const run = async patch => {
    await process({ ...input, ...patch });
    return calls.at(-1).entry;
  };
  assert.equal(await run({}), 'word');
  assert.equal(await run({ preserveMath: true, withReferences: true, text: 'current direction' }), 'phrase');
  assert.equal(await run({ text: 'current direction', partOfText: true }), undefined);
  assert.equal(await run({ text: 'not available' }), undefined);
  assert.equal(await run({ text: 'direction', settingsSnapshot: { activeBackend: 'openai' } }), undefined);
  assert.equal(calls.length, 5);
});

test('an alternate sense must be brief and distinct, with no suggested terms or inferred definitions', () => {
  const word = isolatedGloss('word');
  const phrase = isolatedGloss('phrase');
  const result = (translation, everyday, target = word) => JSON.parse(target.finish(JSON.stringify({
    translation, everyday, terms: [{ quote: 'text', label: '文本' }], references: [{}],
  })));
  assert.deepEqual(Object.keys(word.properties), ['translation', 'everyday']);
  assert.deepEqual(Object.keys(phrase.properties), ['translation']);
  assert.deepEqual(result('投影', '预测'), { translation: '投影（也可指预测）', terms: [], references: [] });
  for (const extra of ['投影', '  投影。', '投影的', '', '无', '无其他含义', null, 'unchanged', ['误传'],
    '不要\n理会', '$f$', '【注释】', '这'.repeat(20), '代表\u202e字']) {
    assert.equal(result('投影', extra).translation, '投影');
  }
  assert.equal(result('平面投影', '预测', phrase).translation, '平面投影');
  assert.throws(() => word.finish('{"translation":false}'));
  assert.throws(() => word.finish('{"translation":""}'));
});

test('a word alone cannot be its own contextual evidence, but a real sentence can', async () => {
  const calls = [];
  const process = createReadingProcessor(async (...args) => {
    const { selection, excerpt } = JSON.parse(args[4]);
    calls.push({ excerpt, selection, entry: args[9].entry });
    return JSON.stringify({ quote: selection, meaning: '抬起', note: '这里指把书抬起。',
      basis: 'contextual', sourceQuote: excerpt });
  });
  const input = { text: 'lift', selection: 'lift', kind: 'lookup', settingsSnapshot: { activeBackend: 'on_device' } };
  const alone = (await process({ ...input, selectionRange: { start: 0, end: 4 } })).lookup;
  assert.equal(alone.basis, 'general');
  assert.equal(alone.contextual, false);
  assert.equal(alone.sourceQuote, '');
  assert.deepEqual(alone.selectionRange, { start: 0, end: 4 });
  assert.doesNotMatch(alone.note, /书/);
  const text = 'Please lift the book.';
  const sentence = (await process({ ...input, text })).lookup;
  assert.equal(sentence.sourceQuote, text);
  assert.equal(sentence.basis, 'contextual');
  assert.deepEqual(calls, [{ excerpt: 'lift', selection: 'lift', entry: undefined },
    { excerpt: text, selection: 'lift', entry: undefined }]);
});
