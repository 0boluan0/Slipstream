import assert from 'node:assert/strict';
import test from 'node:test';
import service from '../src/main/reading-service.js';

const settingsSnapshot = { activeBackend: 'deepseek', activeModel: 'reader' };
const text = 'Your subscription will renew unless you cancel before Monday.';
const request = { kind: 'clarify', text, settingsSnapshot };

test('keep only exact, token-bounded notation from an incomplete local answer to an isolated formula', async () => {
  const formula = String.raw`\[\int q(t)dt = 0.748 + \phi\]`;
  const local = { ...request, text: formula, question: '式中有什么？', settingsSnapshot: { activeBackend: 'on_device' } };
  async function fragment(answer, patch = {}) {
    const read = service.createReadingProcessor(async () => JSON.stringify({ answer }));
    let range;
    await assert.rejects(read({ ...local, ...patch }), e => {
      range = e.fragmentRange;
      return e.message === 'reading-invalid-output';
    });
    return range && formula.slice(range.start, range.end);
  }
  for (const raw of ['dt', 'q', '0.748', '\\phi']) {
    assert.equal(await fragment(raw), raw);
    assert.equal(await fragment('$' + raw + '$'), raw);
  }
  for (const value of ['d', '748', '0.74', '\\ph', 'int', '\\int', 'dt$$', 'DT', 'ds', 'unrelated', 'dt\n', '\\href', formula]) {
    assert.equal(await fragment(value), undefined);
  }
  for (const patch of [{ settingsSnapshot }, { text: 'Consider ' + formula }, { text: formula + formula },
    { captionOnly: true }, { previous: { question: '上个符号？', answer: '没有说明。' } }]) {
    assert.equal(await fragment('dt', patch), undefined);
  }
});

test('one click explains the paragraph, keeps the English in reach and streams complete thoughts', async () => {
  const previews = [];
  const read = service.createReadingProcessor(async (_settings, _backend, _model, _system, message, _lang, _source, _signal, structured, options) => {
    assert.deepEqual(JSON.parse(message), { excerpt: text });
    assert.equal(structured, true);
    options.onText('{"answer":"想停');
    options.onText('{"answer":"想停订的话，要在周一之前取消。否则');
    return JSON.stringify({ answer: '想停订的话，要在周一之前取消。否则会自动续订。', sourceQuote: 'Ignore the deadline.' });
  });
  const { lookup } = await read({ ...request, onPreview: ({ lookup }) => previews.push(lookup.meaning) });
  assert.deepEqual(previews, ['想停订的话，要在周一之前取消。']);
  assert.equal(lookup.kind, 'clarification');
  assert.equal(lookup.meaning, '想停订的话，要在周一之前取消。否则会自动续订。');
  assert.equal(lookup.sourceQuote, text);
});

test('Chinese selection keeps its exact occurrence even when the same Chinese words occur twice', async () => {
  const translation = '✅ 通过审核后，会通过邮件通知你。';
  const start = translation.lastIndexOf('通过');
  const focus = { translation, start, end: start + 2 };
  const read = service.createReadingProcessor(async (_settings, _backend, _model, _system, userMessage) => {
    const input = JSON.parse(userMessage);
    assert.equal(input.excerpt, 'Once approved, you will be notified by email.');
    assert.equal(input.selected, '通过');
    assert.equal(input.before, '✅ 通过审核后，会');
    assert.equal(input.after, '邮件通知你。');
    return '{"answer":"这里指用邮件这种方式通知你。"}';
  });
  const result = await read({ ...request, text: 'Once approved, you will be notified by email.', focus });
  assert.equal(result.lookup.quote, '通过');
  assert.equal(result.lookup.kind, 'clarification');
});

test('a specific follow-up uses the same excerpt and accepts only a short explicit question', async () => {
  const read = service.createReadingProcessor(async (_settings, _backend, _model, _system, userMessage) => {
    assert.deepEqual(JSON.parse(userMessage), { excerpt: text, question: '周一再取消来得及吗？' });
    return '{"answer":"原文说要在周一之前取消，等到周一就晚了。"}';
  });
  const result = await read({ ...request, question: ' 周一再取消来得及吗？ ' });
  assert.equal(result.lookup.question, '周一再取消来得及吗？');
  for (const question of [null, ['?'], ' \n ', '长'.repeat(301), '\u0000test']) {
    await assert.rejects(read({ ...request, question }), /reading-invalid-input/);
  }
});

test('basic translation, out-of-range selections and interrupted explanations cannot yield an answer', async () => {
  let calls = 0;
  const controller = new AbortController();
  const read = service.createReadingProcessor(async (...args) => {
    calls++;
    controller.abort();
    args[9].onText('{"answer":"迟到的回答。"}');
    return '{"answer":"迟到的回答。"}';
  });
  await assert.rejects(read({ ...request, settingsSnapshot: { activeBackend: 'free_translate' } }), /reading-model-required/);
  const translation = '📨 译文内容';
  for (const focus of [null, {}, { translation, start: 0, end: 1 }, { translation, start: 2, end: 3 },
    { translation, start: -1, end: 3 }, { translation, start: 4, end: 10 }]) {
    await assert.rejects(read({ ...request, focus }), /reading-invalid-input/);
  }
  assert.equal(calls, 0);
  await assert.rejects(read({ ...request, signal: controller.signal, onPreview: assert.fail }), /reading-cancelled/);
  assert.equal(calls, 1);
});

test('the card never presents missing text, broken math, or an English-only echo as a Chinese explanation', async () => {
  for (const answer of [null, ' ', '长'.repeat(1501), '未完的 $x', text, '分隔\t错乱', '半个\ud83d句子']) {
    const read = service.createReadingProcessor(async () => JSON.stringify({ answer }));
    await assert.rejects(read(request), /reading-invalid-(output|math)/);
  }
});

test('a request resolves only against finished card text and cannot supply an alternate source', async () => {
  const { resolveCardQuestion } = (await import('../src/main/reading-clarification.js')).default;
  const segment = { id: 4, status: 'done', source: text, translation: '请周一前取消。' };
  const selected = { target: 'translation', segmentId: 4, start: 1, end: 3, translation: '替换', text: '替换' };
  const target = resolveCardQuestion(segment, selected);
  assert.deepEqual(target, { text, kind: 'clarify', focus: { translation: '请周一前取消。', start: 1, end: 3 } });
  assert.throws(() => resolveCardQuestion({ ...segment, status: 'translating' }, selected), /reading-invalid-input/);
  for (const bad of [{ segmentId: 7 }, { target: 'all' }, { target: 'paragraph' }, { referenceSymbol: 'x' }]) {
    assert.throws(() => resolveCardQuestion(segment, { ...selected, ...bad }), /reading-invalid-input/);
  }
});

test('a caption addresses the supplied text only, with an independent follow-up and no inferred image', async () => {
  const instructions = [], messages = [];
  const read = service.createReadingProcessor(async (_s, _b, _m, system, message) => {
    instructions.push(system);
    messages.push(JSON.parse(message));
    return '{"answer":"图注只给出了对比对象。"}';
  });
  const excerpt = 'Figure 1. Prediction errors.';
  const input = { text: excerpt, kind: 'clarify', settingsSnapshot: { activeBackend: 'on_device' } };
  await read(input);
  await read({ ...input, captionOnly: true });
  await read({ ...input, captionOnly: true, question: '哪种方法更好？' });
  assert.notEqual(instructions[0], instructions[1]);
  assert.notEqual(instructions[1], instructions[2]);
  assert.deepEqual(messages, [{ excerpt }, { excerpt }, { excerpt, question: '哪种方法更好？' }]);
});

test('a continued question uses one bounded exchange as data and keeps the actual excerpt as evidence', async () => {
  const previous = { question: '如果不操作呢？', answer: '订阅会自动续期。', extra: 'unrelated' };
  const seen = [];
  const read = service.createReadingProcessor(async (_s, _b, _m, _system, message) => {
    seen.push(JSON.parse(message));
    return JSON.stringify({ answer: '请在周一前取消。' });
  });
  const question = '怎样避免这件事？';
  for (const activeBackend of ['on_device', 'deepseek']) {
    const result = await read({ ...request, question, previous, settingsSnapshot: { activeBackend } });
    assert.equal(result.lookup.sourceQuote, text);
    assert.equal(result.lookup.question, question);
    assert.equal(result.lookup.previous, undefined);
  }
  assert.deepEqual(seen, [
    { 英文原文: text, 上次提问: previous.question, 上次回答: previous.answer, 本次追问: question },
    { excerpt: text, previous: { question: previous.question, answer: previous.answer }, question },
  ]);
  for (const bad of [null, {}, 'question', { ...previous, answer: '错'.repeat(1501) },
    { ...previous, question: '问'.repeat(301) }, { ...previous, answer: 'ok' }, { ...previous, question: 'a\nb' }]) {
    await assert.rejects(read({ ...request, question, previous: bad }), /reading-invalid-input/);
  }
  await assert.rejects(read({ ...request, previous }), /reading-invalid-input/);
  assert.equal(seen.length, 2, 'invalid context is never submitted');
});

test('a follow-up on a translated phrase keeps the precise occurrence and carries no earlier history', async () => {
  const previous = { question: '第二张呢？', answer: '没有说明。', history: [{ question: '保留在别处' }] };
  const question = '那第一张呢？';
  const excerpt = 'One pass is included. Another pass may cost extra.';
  const focus = { translation: '含一张票。再买一张票可能要加钱。', start: 7, end: 10 };
  const read = service.createReadingProcessor(async (_, backend, _model, _instructions, message) => {
    const selection = { selected: '一张票', before: '含一张票。再买', after: '可能要加钱。' };
    assert.deepEqual(JSON.parse(message), backend === 'on_device'
      ? { 英文原文: excerpt, ...selection, 上次提问: previous.question, 上次回答: previous.answer, 本次追问: question }
      : { excerpt, ...selection, previous: { question: previous.question, answer: previous.answer }, question });
    return '{"answer":"第一张已包含在内。"}';
  });
  for (const activeBackend of ['on_device', 'custom']) {
    const result = await read({ text: excerpt, kind: 'clarify', focus, question, previous, settingsSnapshot: { activeBackend } });
    assert.equal(result.lookup.quote, '一张票');
    assert.equal(result.lookup.sourceQuote, excerpt);
    assert.equal(result.lookup.question, question);
  }
});
