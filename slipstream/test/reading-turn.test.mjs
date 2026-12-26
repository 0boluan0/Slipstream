import assert from 'node:assert/strict';
import test from 'node:test';
import * as turn from '../src/main/reading-turn.js';

const ask = { segmentId: 0, target: 'translation', start: 2, end: 6, revision: 8, question: '谁来检查？' };
const result = { segmentId: 0, kind: 'clarification', question: ask.question, meaning: '由收件人检查。' };
const next = { ...ask, question: '那另一处呢？' };

test('the current card can continue exactly one completed answer using its own opaque reference', () => {
  const completed = turn.withReplyOption(result, ask, 3, 'on_device');
  const previous = { question: result.question, answer: result.meaning };
  const reply = { ...next, replyTo: completed.reply.id, previous: { answer: '错误' } };
  assert(completed.reply.enabled);
  assert.deepEqual(turn.resolveTurn(completed, 'done', reply, 3).exchange, previous);
  assert.equal(turn.resolveTurn(completed, 'done', { ...next, previous }, 3), null);
  const link = turn.resolveTurn(completed, 'done', reply, 3);
  const failed = { kind: 'clarification', segmentId: 0, previousTurn: link };
  assert.deepEqual(turn.resolveTurn(failed, 'error', reply, 3), link, 'retry must use the same completed answer');
  const second = turn.withReplyOption({ ...failed, question: next.question, meaning: '第二处由发件人检查。' }, reply, 3, 'on_device');
  assert.notEqual(second.reply.id, completed.reply.id);
  assert.deepEqual(turn.resolveTurn(second, 'done', { ...reply, replyTo: second.reply.id }, 3).exchange,
    { question: next.question, answer: second.meaning });
  assert.throws(() => turn.resolveTurn(second, 'done', reply, 3), /reading-invalid-input/);
});

test('a different selection, card, generation, incomplete answer or a fabricated ID cannot reuse a turn', () => {
  const answer = turn.withReplyOption(result, ask, 3, 'on_device');
  const reply = { ...next, replyTo: answer.reply.id };
  for (const changed of [{ target: 'paragraph' }, { target: 'source' }, { start: 1 }, { end: 4 }, { segmentId: 8 },
    { revision: 9 }, { replyTo: true }, { replyTo: 'untrusted' }, { question: undefined }]) {
    assert.throws(() => turn.resolveTurn(answer, 'done', { ...reply, ...changed }, 3), /reading-invalid-input/);
  }
  for (const [lookup, status, gen] of [[null, 'done', 3], [answer, 'loading', 3], [answer, 'done', 4],
    [turn.withReplyOption(result, ask, 3, 'on_device'), 'done', 3], [answer, 'composing', 3]]) {
    assert.throws(() => turn.resolveTurn(lookup, status, reply, gen), /reading-invalid-input/);
  }
  for (const backend of ['deepseek', 'openai', 'custom', 'ollama']) {
    assert.equal(turn.withReplyOption(result, ask, 3, backend).reply.enabled, false);
  }
  assert.equal(turn.withReplyOption({ ...result, question: undefined }, ask, 3, 'on_device').reply.enabled, false);
  for (const other of [{ kind: 'translation' }, { kind: 'concept', localCard: true }, { reference: true }]) {
    assert(!turn.withReplyOption(other, ask, 3, 'on_device').reply);
  }
});
