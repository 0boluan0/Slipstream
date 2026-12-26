'use strict';

const assert = require('node:assert/strict');
const { stringFieldPrefix, readablePrefix } = require('../src/main/reading-stream');
const { createReadingProcessor } = require('../src/main/reading-service');

async function main() {
  const sentence = '条件是 $x \\ge 0$。';
  const raw = JSON.stringify({ nested: { meaning: '不能显示。' }, quote: 'test', meaning: sentence + '下一句还在生成。', note: '' });
  const observed = [];
  for (let end = 1; end <= raw.length; end++) {
    const field = stringFieldPrefix(raw.slice(0, end), 'meaning');
    if (!field) continue;
    const prefix = readablePrefix(field);
    if (prefix && observed.at(-1) !== prefix) observed.push(prefix);
  }
  assert.deepEqual(observed, [sentence, sentence + '下一句还在生成。']);
  assert.equal(stringFieldPrefix('{"data":{"meaning":"错误。"}}', 'meaning'), null);
  assert.equal(stringFieldPrefix('<think>隐藏思考。</think>{"meaning":"答案。"}', 'meaning'), null);
  assert.equal(readablePrefix({ text: '关系是 $x + y。', complete: false }), '');
  assert.equal(readablePrefix({ text: '第一句。公式是 $$x。', complete: false }), '第一句。');
  assert.equal(readablePrefix({ text: '第一句。[[SLIPSTREAM_MATH_0]] 后面。', complete: false }), '第一句。');
  assert.equal(readablePrefix({ text: '第一句。\uD83D', complete: true }), '第一句。');
  assert.equal(stringFieldPrefix('{"meaning":"\\u4e', 'meaning').text, '');
  assert.equal(stringFieldPrefix('{"meaning":"\\q"}', 'meaning'), null);
  for (const invalid of ['{"translation" "ignored": "错读成值。"}', '{"translation":true "并非字段值。"}',
    '{"nested":{} "translation":"缺逗号。"}', '{"quote":"q","meaning" "ignored":"错读。"}']) {
    assert.equal(stringFieldPrefix(invalid, invalid.includes('meaning') ? 'meaning' : 'translation'), null);
  }
  const settingsSnapshot = { activeBackend: 'deepseek', activeModel: 'fixture' };
  const source = 'A sample mean is the arithmetic average of the sample values.';
  const lookupRaw = JSON.stringify({ quote: 'sample mean', meaning: '样本均值是各个样本值的算术平均。', note: '本段给出它的定义。', basis: 'defined', sourceQuote: source });
  let calls = 0;
  const previews = [];
  const processor = createReadingProcessor(async (...args) => {
    calls++;
    for (let end = 1; end <= lookupRaw.length; end++) args[9].onText(lookupRaw.slice(0, end));
    assert(previews.length, 'a sentence must arrive before the provider resolves');
    return lookupRaw;
  });
  const final = await processor({ text: source, kind: 'lookup', selection: 'sample mean', settingsSnapshot,
    onPreview: value => previews.push(value) });
  assert.equal(calls, 1);
  assert.equal(previews[0].lookup.meaning, final.lookup.meaning);
  assert.equal(previews[0].lookup.basis, undefined, 'preview does not claim verified source attribution');
  const cancelled = new AbortController();
  const cancelling = createReadingProcessor(async (...args) => {
    cancelled.abort(); args[9].onText(lookupRaw); return lookupRaw;
  });
  await assert.rejects(cancelling({ text: source, kind: 'lookup', selection: 'sample mean', settingsSnapshot,
    signal: cancelled.signal, onPreview: () => assert.fail('late preview') }), /reading-cancelled/);
  const mathSource = 'The bound is $$x \\ge 0$$. Equality holds at zero.';
  const mathPreviews = [];
  const mathematics = createReadingProcessor(async (...args) => {
    const response = JSON.stringify({ translation: '边界为 [[SLIPSTREAM_MATH_0]]。零点取得等号。', terms: [] });
    for (let end = 1; end <= response.length; end++) args[9].onText(response.slice(0, end));
    return response;
  });
  await mathematics({ text: mathSource, withTerms: true, preserveMath: true, settingsSnapshot,
    onPreview: value => mathPreviews.push(value.translation) });
  assert.deepEqual(mathPreviews, ['边界为 $$x \\ge 0$$。', '边界为 $$x \\ge 0$$。零点取得等号。']);
  const flawedPreviews = [];
  const flawed = createReadingProcessor(async (...args) => {
    args[9].onText?.(JSON.stringify({ translation: '重复 [[SLIPSTREAM_MATH_0]]、[[SLIPSTREAM_MATH_0]]。', terms: [] }));
    args[9].onText?.(JSON.stringify({ translation: '未知 [[SLIPSTREAM_MATH_10]]。', terms: [] }));
    return JSON.stringify({ translation: '边界为 [[SLIPSTREAM_MATH_0]]。', terms: [] });
  });
  await flawed({ text: mathSource, withTerms: true, preserveMath: true, settingsSnapshot,
    onPreview: value => flawedPreviews.push(value) });
  assert.deepEqual(flawedPreviews, [], 'known duplicate or invented formula placeholders never become previews');
  const inventedPreviews = [];
  const invented = createReadingProcessor(async (...args) => {
    args[9].onText(JSON.stringify({ translation: '结果为 $x+y$。', terms: [] }));
    return JSON.stringify({ translation: '输出为正。', terms: [] });
  });
  await invented({ text: 'The output is positive.', withTerms: true, preserveMath: true, settingsSnapshot,
    onPreview: value => inventedPreviews.push(value) });
  assert.deepEqual(inventedPreviews, [], 'an image excerpt with no formulas cannot stream invented mathematics');
  let reviewCalls = 0;
  const deferred = createReadingProcessor(async (...args) => {
    reviewCalls++;
    if (JSON.parse(args[4]).candidates) return '{"keep":[0]}';
    return JSON.stringify({ translation: '讨论样本均值和方差。', terms: [
      { quote: 'sample mean', label: '样本均值', role: 'core' }, { quote: 'variance', label: '方差', role: 'core' }] });
  });
  const readable = await deferred({ text: 'The sample mean and variance.', withTerms: true, deferTermReview: true, settingsSnapshot });
  assert.equal(reviewCalls, 1, 'optional review does not occupy the translation queue');
  assert.equal(readable.termsStatus, 'reviewing');
  assert.deepEqual((await readable.reviewTerms()).terms.map(term => term.quote), ['sample mean']);
  assert.equal(reviewCalls, 2);
  console.log('Reading stream content checks passed: sentence boundaries, JSON escapes, nested data, formula restoration, cancellation and deferred optional review.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
