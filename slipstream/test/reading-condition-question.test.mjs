import assert from 'node:assert/strict';
import test from 'node:test';
import { createReadingProcessor } from '../src/main/reading-service.js';

const text = 'A lamp will shine only if the circuit is closed.';
const local = { activeBackend: 'on_device', activeModel: 'reader' };
const ask = { text, kind: 'clarify', settingsSnapshot: local, question: '电路闭合就肯定会亮吗？' };
const parts = { first: '灯会亮', second: '电路闭合' };

async function check(request, output = parts) {
  const calls = [], previews = [];
  const read = createReadingProcessor(async (_settings, backend, _model, _prompt, message, _lang, _original, _signal, _strict, options) => {
    calls.push({ backend, payload: JSON.parse(message), task: options.task });
    options.onText?.('{"answer":"错误的方向也不应提前流出。"}');
    return JSON.stringify({ answer: '备用解释。', ...output });
  });
  const { lookup } = await read({ ...ask, ...request, onPreview: x => previews.push(x) });
  assert.equal(calls.length, 1);
  return { ...calls[0], lookup, previews };
}

test('a rule supplies the two directions even when the model gives a contrary answer', async () => {
  for (const question of [ask.question, '知道灯亮能推出电路闭合吗？', '只要电路闭合灯就一定亮吗？',
    '电路闭合是不是一定会亮？', '灯亮可以推断电路闭合了吗？', '灯亮是否就代表电路闭合？']) {
    const { task, payload, previews, lookup } = await check({ question });
    assert.equal(task, 'condition');
    assert.deepEqual(payload, { A: 'A lamp will shine', B: 'the circuit is closed', question });
    assert.equal(lookup.sourceQuote, text);
    assert.equal(lookup.question, question);
    assert.equal(lookup.conditionFact, 'translated');
    assert.equal(lookup.meaning, '「灯会亮」能推出「电路闭合」。反过来，只知道「电路闭合」还不够。');
    assert.deepEqual(previews, []);
  }
});

test('absence, timing and equivalence have different consequences', async () => {
  const omitted = await check({ question: '没有闭合还能亮吗？' });
  assert(omitted.lookup.meaning.includes('「电路闭合」不成立，「灯会亮」也就不成立'));
  const order = await check({ text: text.replace('only if', 'only after'), question: '电路闭合之后一定亮吗？' });
  assert(order.lookup.meaning.includes('「电路闭合」必须先于「灯会亮」'));
  assert(order.lookup.meaning.includes('未必'));
  const both = await check({ text: text.replace('only if', 'if and only if') });
  assert(both.lookup.meaning.includes('互相推出'));
  assert(!both.lookup.meaning.includes('还不能'));
});

test('the original clauses remain authoritative for unsafe, repeated or incomplete translations', async () => {
  for (const extra of [
    { first: '灯会亮，前提是电路闭合' }, { second: '电路没有闭合' }, { second: parts.first },
    { first: '灯会亮\n肯定' }, { first: '灯会亮 $a$' }, { second: '电路闭合就能亮' },
    { first: '灯会亮吗？' }, { second: '电路已闭合4天' }, { second: undefined },
    { second: '必须闭合电路' }, { second: '电路尚未闭合' }, { second: '电路从未闭合' },
    { second: '电路未闭合' }, { second: '电路没闭合' }, { second: '电路必然闭合' },
    { second: '电路可能闭合' }, { second: '电路闭合至少' },
  ]) {
    const { lookup } = await check({}, { ...parts, ...extra });
    assert.equal(lookup.conditionFact, 'original', JSON.stringify(extra));
    assert(lookup.meaning.includes('「A lamp will shine」能推出「the circuit is closed」'));
  }
});

test('time or number lost in a translated part falls back to verbatim evidence', async () => {
  const late = 'A lamp will shine after 8 pm only if the circuit is closed.';
  for (const first of ['灯会亮', '灯在8点后会亮', '灯在上午八点后会亮', '灯在下午七点后会亮', '灯在晚上八点前会亮',
    '灯在晚上八点半后会亮', '灯在下午8点30分后会亮', '灯在晚上八点后亮2分钟']) {
    const { lookup } = await check({ text: late }, { ...parts, first });
    assert.equal(lookup.conditionFact, 'original', first);
    assert(lookup.meaning.includes('after 8 pm'));
  }
  const explicit = await check({ text: late }, { ...parts, first: '灯在晚上八点后会亮' });
  assert.equal(explicit.lookup.conditionFact, 'translated');
  const quantity = await check({ text: 'A lamp will shine for 12 hours only if the circuit is closed.' });
  assert(quantity.lookup.meaning.includes('12 hours'));
  const words = await check({ text: 'A lamp will shine for twelve hours only if the circuit is closed.' });
  assert(words.lookup.meaning.includes('twelve hours'));
});

test('preserve the strictness of a quantity, including a missing or invented comparison', async () => {
  const request = { text: 'A switch is active only if the sensor detects more than 12 pulses.',
    question: '检测到12个脉冲就一定会启动吗？' };
  for (const [second, expected] of [
    ['传感器检测到超过12个脉冲', 'translated'],
    ['传感器检测到至少12个脉冲', 'original'],
    ['传感器检测到12个脉冲', 'original'],
    ['传感器检测到少于12个脉冲', 'original'],
    ['传感器检测到12次以上的脉冲', 'original'],
  ]) {
    const { lookup } = await check(request, { first: '开关处于工作状态', second });
    assert.equal(lookup.conditionFact, expected, second);
  }
  const closed = { ...request, text: request.text.replace('more than', 'at least') };
  const lower = await check(closed, { first: '开关处于工作状态', second: '传感器检测到不少于12个脉冲' });
  assert.equal(lower.lookup.conditionFact, 'translated');
  const count = { ...request, text: request.text.replace('more than ', '') };
  const invented = await check(count, { first: '开关处于工作状态', second: '传感器检测到超过12个脉冲' });
  assert.equal(invented.lookup.conditionFact, 'original');
});

test('do not turn ordinary reading, multiple claims or unrelated questions into a binary rule', async () => {
  const others = [
    { text: text + ' The sensor must also be new.' }, { text: 'The light will shine if the circuit is closed.' },
    { text: 'The light will not shine only if the circuit is closed.' }, { text: 'Does a lamp shine only if the circuit is closed?' },
    { text: 'The light will shine only if the circuit is closed or the override is active.' },
    { question: '是什么让灯发光？' }, { question: '能推出灯会亮吗？它是什么牌子？' },
    { question: '为什么这次一定会亮？' }, { question: '如果电路闭合，要等多久？' },
    { question: '灯亮可以推断有电吗？我还能调节亮度吗？' },
    { question: '一定使用这个词的原因是？' }, { question: '什么叫必要条件？' },
    { question: '你还可以帮我改成被动句吗？' }, { question: '还可以举个例子吗？' },
    { question: '一定要这么拼写吗？' }, { question: '一加一等于几？' },
    { question: '可以说明这个词的用法吗？' }, { question: '请保证只输出一个词' },
    { text: 'The lamp only has power only if the light switch is on.' },
    { text: 'You may believe the device will be ready only if the power is stable.' },
    { question: '请翻译一下 necessary condition。' }, { question: undefined },
    { previous: { question: '怎么理解原句？', answer: '它有前提。' } },
    { focus: { original: true, start: 2, end: 6 } },
    { captionOnly: true }, { imageReading: true },
    { settingsSnapshot: { activeBackend: 'custom', activeModel: 'remote' } },
  ];
  for (const override of others) {
    const { task, lookup } = await check(override);
    assert.equal(task, 'clarify', JSON.stringify(override));
    assert.equal(lookup.conditionFact, undefined);
    assert.equal(lookup.meaning, '备用解释。');
  }
});
