import test from 'node:test';
import assert from 'node:assert/strict';
import { transcribe, validateMode } from '../src/main/local-reader/handwriting.js';

const image = 'data:image/png;base64,iVBORw0KGgo=';
const settings = { activeBackend: 'on_device', screenshotReadingMode: 'image', setupMode: 'full' };
const expectUsage = { prompt_tokens: 43, completion_tokens: 15, total_tokens: 58 };
function reader(answer, reason = 'stop', count = 1) {
  const calls = [];
  const run = async (options = {}) => {
    const input = { image, mode: 'formula', settingsSnapshot: settings, ...options };
    const engine = { use: async (fn, signal, prepare, profile) => {
      assert.equal(profile, 'handwriting');
      assert.equal(prepare, undefined, 'no printed recognition or hints');
      return fn({ async *events(payload, running) {
        assert.equal(running, signal);
        calls.push(payload);
        for (let i = 0; i < count; i++) yield { choices: [{ delta: { content: answer } }] };
        if (reason) yield { choices: [{ finish_reason: reason }] };
        yield { choices: [], usage: expectUsage };
      } }, signal);
    } };
    return transcribe(engine, input);
  };
  return { calls, run };
}

test('a handwritten crop is local, explicit, bounded, preserves signs and never receives printed guesses', async () => {
  const text = String.raw`\[u=-\frac{1}{1+x^2}\]`;
  const { run, calls } = reader(text);
  const receipts = [];
  const result = await run({ onUsage: receipt => receipts.push(receipt) });
  assert.equal(result.source, text);
  assert.equal(calls.length, 1);
  const request = calls[0];
  assert.equal(request.max_tokens, 496);
  assert.equal(request.temperature, 0);
  assert.equal(request.model, 'PaddleOCR-VL-1.6');
  assert.deepEqual(request.messages, [{ role: 'user', content: [
    { type: 'image_url', image_url: { url: image } }, { type: 'text', text: 'Formula Recognition:' },
  ] }]);
  assert.deepEqual(receipts, [{ model: request.model, usage: expectUsage }]);
});

test('the mixed option preserves neighbouring sentences, symbols, paragraphs and capitalization', async () => {
  const text = 'For every \\(V_1\\)\n\nkeep the endpoint.';
  const { run, calls } = reader(text);
  assert.equal((await run({ mode: 'note' })).source, text);
  assert.equal(calls[0].messages[0].content[1].text, 'OCR:');
});

test('a changed destination, unsupported mode, bad image or cancellation cannot start an ink read', async () => {
  const { run, calls } = reader('must not run');
  for (const patch of [{ activeBackend: 'ollama' }, { activeBackend: 'openai' }, { screenshotReadingMode: 'text' },
    { setupMode: 'translation-only' }]) {
    await assert.rejects(run({ settingsSnapshot: { ...settings, ...patch } }), /destination/u);
  }
  for (const mode of ['ink', 'auto', '__proto__', ['formula'], null, { path: '/' }, '']) {
    await assert.rejects(run({ mode }), /mode/u);
    assert.equal(validateMode(mode), false);
  }
  await assert.rejects(run({ image: 'https://example.org/image' }), /invalid-image/u);
  await assert.rejects(run({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls.length, 0);
});

test('never pass a broken, empty, repeated or truncated stream as a complete formula', async () => {
  for (const [text, reason, count] of [['x', null], ['x', 'length'], ['x', 'error'], ['   '],
    ['[end]', 'stop', 80], ['x'.repeat(5000)], ['A\u0000B']]) {
    const { run } = reader(text, reason, count);
    await assert.rejects(run(), /handwriting-incomplete/u);
  }
});

test('the optional specialist receives only explicit formula crops and reports its own model', async () => {
  const profiles = [], calls = [], receipts = [];
  const engine = { use: (fn, signal, _prepare, profile) => {
    profiles.push(profile);
    return fn({ async *events(payload) {
      calls.push(payload.model);
      yield { choices: [{ delta: { content: '$$ a _ {b} $$' }, finish_reason: 'stop' }], usage: expectUsage };
    } }, signal);
  } };
  const read = (mode, useFormulaModel) => transcribe(engine, {
    image, mode, useFormulaModel, settingsSnapshot: settings, onUsage: data => receipts.push(data.model),
  }, { formulaPresent: () => true, unimumerPresent: () => false });
  assert.equal((await read('formula', true)).source, '$$a_{b}$$');
  assert.equal((await read('note', true)).source, '$$ a _ {b} $$');
  await read('formula', false);
  await read('formula', 'other-model');
  assert.deepEqual(profiles, ['ink-formula', 'handwriting', 'handwriting', 'handwriting']);
  assert.deepEqual(calls, ['GLM-OCR', ...Array(3).fill('PaddleOCR-VL-1.6')]);
  assert.deepEqual(receipts, calls);
});
