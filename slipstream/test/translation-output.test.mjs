import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadingProcessor } from '../src/main/reading-service.js';

const settingsSnapshot = { activeBackend: 'on_device' };
const options = { settingsSnapshot, withTerms: true, preserveMath: true };
const text = 'When $U$ increases, the output changes.';

test('an English-only local echo is neither a preview nor a finished translation, and only prose is retried once', async () => {
  const requests = [], previews = [];
  const read = createReadingProcessor(async (...args) => {
    const { excerpt, translationExcerpt } = JSON.parse(args[4]);
    requests.push({ excerpt, translationExcerpt });
    const raw = JSON.stringify({ translation: requests.length === 1 ? text : '当 [[SLIPSTREAM_MATH_0]] 增大时，输出会改变。', terms: [] });
    args[9].onText?.(raw);
    return raw;
  });
  const result = await read({ ...options, text, onPreview: v => previews.push(v.translation) });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].excerpt, 'When [[SLIPSTREAM_MATH_0]] increases, the output changes.');
  assert.ok(previews.every(line => !line.includes('When')));
  assert.equal(result.translation, '当 $U$ 增大时，输出会改变。');
});

test('a second English echo or a retry which lost a formula is rejected', async () => {
  for (const retry of ['The output changes when [[SLIPSTREAM_MATH_0]] increases.', '输出会改变。', '当 [[SLIPSTREAM_MATH_0]] = $G$ 时会变。']) {
    let calls = 0;
    const read = createReadingProcessor(async () => JSON.stringify({ translation: ++calls === 1 ? text : retry, terms: [] }));
    await assert.rejects(read({ ...options, text }), /reading-(?:untranslated|image-math-mismatch)/u);
    assert.equal(calls, 2);
  }
});

test('local repair ignores a bare abbreviation and never submits an extra paid request', async () => {
  let calls = 0;
  const read = createReadingProcessor(async (...args) => {
    calls++;
    return JSON.stringify({ translation: args[6], terms: [] });
  });
  assert.equal((await read({ ...options, text: 'RSS' })).translation, 'RSS');
  await assert.rejects(read({ ...options, text: 'The checksum is valid.', settingsSnapshot: { activeBackend: 'openai' } }),
    /reading-untranslated/u);
  assert.equal(calls, 2);
});

test('a repeated mark immediately after a protected formula disappears in preview and final copy without editing the formula', async () => {
  for (const [tex, mark, expected] of [['x,', '，', ''], ['p.', '。', ''], ['k;', '；', ''],
    ['x', '，', '，'], ['x\\,', '，', '，'], ['n!', '！', '！'], ['a,', '。', '。']]) {
    const previews = [];
    const read = createReadingProcessor(async (...args) => {
      const expression = args[9].literalVariables ? '$' + tex + '$' : '[[SLIPSTREAM_MATH_0]]';
      const raw = JSON.stringify({ translation: '令 ' + expression + mark + '随后继续。', terms: [] });
      args[9].onText(raw);
      return raw;
    });
    const result = await read({ ...options, text: 'Set $' + tex + '$ then continue.', onPreview: v => previews.push(v.translation) });
    assert.equal(result.translation, '令 $' + tex + '$' + expected + '随后继续。');
    assert.equal(previews.at(-1), result.translation);
  }
});

test('optional concept buttons omit sentences and relative clauses without disabling manual lookups', async () => {
  for (const [source, quote, accepted] of [
    ['Wait until the clock stops.', 'Wait until the clock stops.', false],
    ['Users who need assistance may stay.', 'Users who need assistance', false],
    ['The bound holds for a positive definite matrix.', 'positive definite matrix', true],
    ['We now define the Lagrange multiplier.', 'Lagrange multiplier', true],
  ]) {
    const read = createReadingProcessor(async () => JSON.stringify({
      translation: '这是测试内容。', terms: [{ quote, label: '概念', role: 'core' }],
    }));
    const result = await read({ ...options, text: source });
    assert.deepEqual(result.terms.map(t => t.quote), accepted ? [quote] : []);
  }
});
