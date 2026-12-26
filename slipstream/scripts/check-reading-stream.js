const assert = require('node:assert/strict');
const Module = require('node:module');
const { Stream } = require('openai/streaming');

const originalLoad = Module._load;
const recordedUsage = [];
let handler;
let calls;
let requests;
class FakeOpenAI {
  constructor(options) {
    assert.equal(options.maxRetries, 0);
    this.chat = { completions: { create: async (body, options) => {
      calls += 1;
      requests.push(body);
      return handler(body, options.signal);
    } } };
  }
}
class FakeAnthropic {
  constructor(options) {
    assert.equal(options.maxRetries, 0);
    this.messages = { create: async (body, options) => {
      calls += 1;
      requests.push(body);
      return handler(body, options.signal);
    } };
  }
}
Module._load = function (request, parent, isMain) {
  if (request === 'openai') return FakeOpenAI;
  if (request === '@anthropic-ai/sdk') return FakeAnthropic;
  if (request === './reading-usage' && parent?.filename.endsWith('/main/llm-service.js')) {
    return { recordReadingUsage: (...args) => recordedUsage.push(args) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { processLlmBackend } = require('../src/main/llm-service');
const settings = { deepseekApiKey: 'fixture-key', openaiApiKey: 'fixture-key', anthropicApiKey: 'fixture-key' };
const delta = (content, extra = {}) => ({ model: 'fixture-model', choices: [{ index: 0, delta: { content, ...extra } }] });
const finish = reason => ({ choices: [{ index: 0, delta: {}, finish_reason: reason }] });
const usage = { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 };
function streamFrom(events) {
  return { controller: new AbortController(), async *[Symbol.asyncIterator]() { yield* events; } };
}
function run(backend, options, signal) {
  return processLlmBackend(settings, backend, 'fixture-model', 'system', 'user', 'en', 'source', signal, true, {
    maxTokens: 123, timeoutMs: 1000, retries: 2, ...options,
  });
}
async function check(name, test) {
  calls = 0;
  requests = [];
  recordedUsage.length = 0;
  await test();
  console.log('ok - ' + name);
}
async function main() {
  await check('OpenAI SSE handles one-byte UTF-8 chunks, cumulative text, reasoning exclusion and final usage', async () => {
    const text = [delta('', { reasoning_content: 'PRIVATE_REASONING' }), delta('你好'), delta('，𝜆。'), finish('stop'), { choices: [], usage }]
      .map(value => 'data: ' + JSON.stringify(value) + '\n\n').join('') + 'data: [DONE]\n\n';
    const bytes = new TextEncoder().encode(text);
    handler = () => Stream.fromSSEResponse(new Response(new ReadableStream({
      start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); },
    })), new AbortController());
    const visible = [];
    const usages = [];
    assert.equal(await run('openai', { onText: value => visible.push(value), onUsage: value => usages.push(value) }), '你好，𝜆。');
    assert.deepEqual(visible, ['你好', '你好，𝜆。']);
    assert.deepEqual(usages, [{ model: 'fixture-model', usage }]);
    assert.deepEqual(recordedUsage, [['openai', 'fixture-model', usage]]);
    assert.equal(requests[0].max_tokens, 123);
    assert.equal(requests[0].stream, true);
    assert.deepEqual(requests[0].stream_options, { include_usage: true });
  });

  await check('DeepSeek streams content only and retains disabled thinking and truncation warning', async () => {
    handler = () => streamFrom([delta('', { reasoning_content: 'PRIVATE_REASONING' }), delta('部分'), finish('length'), { choices: [], usage }]);
    const visible = [];
    const result = await run('deepseek', { onText: value => visible.push(value) });
    assert.deepEqual(visible, ['部分']);
    assert.match(result, /^部分\n\n⚠️ 注意：回复可能被截断/);
    assert.deepEqual(requests[0].thinking, { type: 'disabled' });
    assert.deepEqual(recordedUsage, [['deepseek', 'fixture-model', usage]]);
  });

  await check('Anthropic joins text blocks, excludes thinking and merges cumulative usage once', async () => {
    handler = () => streamFrom([
      { type: 'message_start', message: { model: 'claude-fixture', usage: { input_tokens: 11, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: 'PRIVATE_REASONING' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'PRIVATE_REASONING' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '第一句。' } },
      { type: 'content_block_start', index: 2, content_block: { type: 'text', text: '第二句。' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } },
      { type: 'message_stop' },
    ]);
    const visible = [];
    const usages = [];
    assert.equal(await run('anthropic', { onText: value => visible.push(value), onUsage: value => usages.push(value) }), '第一句。\n第二句。');
    assert.deepEqual(visible, ['第一句。', '第一句。\n第二句。']);
    assert.deepEqual(usages, [{ model: 'claude-fixture', usage: { input_tokens: 11, output_tokens: 9 } }]);
    assert.deepEqual(recordedUsage, [['anthropic', 'claude-fixture', usages[0].usage]]);
    assert.equal(requests[0].stream, true);
    assert.equal(requests[0].max_tokens, 123);
  });

  await check('cancelled before starting never opens a provider request', async () => {
    const controller = new AbortController();
    controller.abort();
    handler = () => { throw Error('must-not-start'); };
    await assert.rejects(run('deepseek', { onText() {} }, controller.signal), error => error.name === 'AbortError');
    assert.equal(calls, 0);
  });

  await check('cancellation after first text aborts stream and suppresses late content and retries', async () => {
    const controller = new AbortController();
    const stream = streamFrom([delta('先'), delta('后'), finish('stop')]);
    handler = () => stream;
    const visible = [];
    await assert.rejects(run('deepseek', { onText(value) { visible.push(value); controller.abort(); } }, controller.signal), error => error.name === 'AbortError');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(visible, ['先']);
    assert.equal(stream.controller.signal.aborted, true);
    assert.equal(calls, 1);
  });

  await check('timeout remains active during body streaming and late completion cannot publish', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const stream = { controller: new AbortController(), async *[Symbol.asyncIterator]() {
      yield delta('先');
      await gate;
      yield delta('后');
      yield finish('stop');
    } };
    handler = () => stream;
    const visible = [];
    await assert.rejects(run('openai', { timeoutMs: 10, onText: value => visible.push(value) }), error => error.message === '模型响应超时');
    assert.equal(stream.controller.signal.aborted, true, 'timeout must abort the stream while the iterator is still waiting');
    release();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(visible, ['先']);
    assert.equal(stream.controller.signal.aborted, true);
    assert.equal(calls, 1);
  });

  await check('stream EOF without finish rejects instead of accepting a partial answer', async () => {
    handler = () => streamFrom([delta('未完')]);
    await assert.rejects(run('openai', { onText() {} }), error => error.code === 'model-stream-incomplete');
    assert.equal(calls, 1);
    assert.deepEqual(recordedUsage, []);
  });

  await check('Anthropic requires message_stop and preserves max_tokens truncation', async () => {
    const events = [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '未完' } },
      { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 2 } },
    ];
    handler = () => streamFrom(events);
    await assert.rejects(run('anthropic', { onText() {} }), error => error.code === 'model-stream-incomplete');
    handler = () => streamFrom([...events, { type: 'message_stop' }]);
    assert.match(await run('anthropic', { onText() {} }), /^未完\n\n⚠️ 注意：回复可能被截断/);
  });

  await check('a retryable connection error after published content never splices a second answer', async () => {
    handler = () => ({ controller: new AbortController(), async *[Symbol.asyncIterator]() {
      yield delta('第一份');
      const error = new Error('fetch failed');
      error.status = 503;
      throw error;
    } });
    const visible = [];
    await assert.rejects(run('openai', { onText: value => visible.push(value) }), /fetch failed/);
    assert.deepEqual(visible, ['第一份']);
    assert.equal(calls, 1);
  });

  await check('a transient failure before any text retains the existing bounded retry', async () => {
    handler = () => {
      if (calls === 1) {
        const error = new Error('temporary provider failure');
        error.status = 503;
        throw error;
      }
      return streamFrom([delta('恢复'), finish('stop')]);
    };
    const visible = [];
    assert.equal(await run('deepseek', { timeoutMs: 3000, onText: value => visible.push(value) }), '恢复');
    assert.deepEqual(visible, ['恢复']);
    assert.equal(calls, 2);
  });

  await check('no callback keeps existing nonstream request and result behavior for all SDK backends', async () => {
    for (const backend of ['openai', 'deepseek', 'anthropic']) {
      handler = () => backend === 'anthropic'
        ? { model: 'fixture-model', content: [{ type: 'text', text: '完整' }], usage, stop_reason: 'end_turn' }
        : { model: 'fixture-model', choices: [{ message: { content: '完整' }, finish_reason: 'stop' }], usage };
      assert.equal(await run(backend, {}), '完整');
      assert.equal(Object.hasOwn(requests.at(-1), 'stream'), false);
      assert.equal(Object.hasOwn(requests.at(-1), 'stream_options'), false);
    }
  });
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { Module._load = originalLoad; });
