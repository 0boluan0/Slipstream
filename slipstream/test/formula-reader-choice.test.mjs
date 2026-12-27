import assert from 'node:assert/strict';
import test from 'node:test';
import { transcribe } from '../src/main/local-reader/handwriting.js';
import { createManager } from '../src/main/local-reader/manager.js';
import { validateSetting } from '../src/main/validation.js';
import symbols from '../src/shared/ink-symbols.cjs';
import math from '../src/shared/reading-math.cjs';

const image = 'data:image/png;base64,iVBORw0KGgo=';
const settings = { activeBackend: 'on_device', screenshotReadingMode: 'image', setupMode: 'full' };
const usage = { prompt_tokens: 48, completion_tokens: 6, total_tokens: 54 };
const both = { unimumerPresent: () => true, formulaPresent: () => true };

async function read({ inventory = both, mode = 'formula', useFormulaModel = true, formulaReader,
  answer = 'A _ { j } = b ^ { 2 }', finish = 'stop' } = {}) {
  let profile, payload, receipt;
  const engine = { use(fn, signal, _prepare, key) {
    profile = key;
    return fn({ async *events(req) {
      payload = req;
      yield { choices: [{ delta: { content: answer }, finish_reason: finish }], usage };
    } }, signal);
  } };
  const { source } = await transcribe(engine, {
    image, mode, useFormulaModel, settingsSnapshot: { ...settings, formulaReader },
    onUsage(data) { receipt = data; },
  }, inventory);
  assert.deepEqual(receipt, { model: payload.model, usage });
  return { source, profile, payload };
}

test('a specialist formula crop becomes one display with editable indices and the actual model on its receipt', async () => {
  const { profile, payload, source } = await read();
  assert.equal(profile, 'ink-unimumer');
  assert.equal(payload.model, 'Uni-MuMER-Qwen3-VL-2B');
  assert.deepEqual(payload.messages.map(m => m.role), ['system', 'user']);
  assert.deepEqual(payload.messages[1].content[0], { type: 'image_url', image_url: { url: image } });
  assert.equal(payload.messages[1].content.length, 2);
  assert.equal(math.isMathOnly(source), true);
  assert.equal(source, '$$A_{j}=b^{2}$$');
  assert.ok(symbols.correction(source));
  assert.equal((await read({ answer: '$$a + b$$' })).source, '$$a+b$$');
  assert.equal((await read({ answer: '\\theta x' })).source, '$$\\theta x$$');
});

test('only an explicit single formula can use the chosen specialist, including an older local pack', async () => {
  const classic = await read({ formulaReader: 'glm', answer: '$$x = 1$$' });
  assert.equal(classic.profile, 'ink-formula');
  assert.equal(classic.payload.model, 'GLM-OCR');
  assert.equal(classic.source, '$$x=1$$');
  assert.equal((await read({ inventory: { ...both, unimumerPresent: () => false } })).profile, 'ink-formula');
  assert.equal((await read({ inventory: { ...both, formulaPresent: () => false }, formulaReader: 'glm' })).profile, 'ink-unimumer');
  for (const options of [{ mode: 'note' }, { useFormulaModel: false }, { useFormulaModel: 'ink-unimumer' }]) {
    const { profile, payload } = await read(options);
    assert.equal(profile, 'handwriting');
    assert.equal(payload.model, 'PaddleOCR-VL-1.6');
    assert.equal(payload.messages.length, 1);
  }
  await assert.rejects(read({ inventory: { formulaPresent: () => false, unimumerPresent: () => false } }), /handwriting-unavailable/u);
});

test('uncertain boundaries remain literal and an interrupted formula never becomes a finished display', async () => {
  for (const answer of ['$a + b', '\\[x', 'See $a$ and $b$', 'x % note', '~~~']) {
    assert.equal((await read({ answer })).source, answer);
  }
  await assert.rejects(read({ answer: 'A = x', finish: 'length' }), /handwriting-incomplete/u);
});

test('the preference is a closed choice, never a path or provider name', () => {
  for (const name of ['unimumer', 'glm']) assert.deepEqual(validateSetting('formulaReader', name), ['formulaReader', name]);
  for (const name of ['file:///model', 'toString', ['glm'], null, 'ink-formula']) {
    assert.throws(() => validateSetting('formulaReader', name));
  }
});

test('the new local formula option checks dependencies, discloses its host and can be cancelled independently', async () => {
  let ink = false, ready = false, start;
  const started = new Promise(resolve => { start = resolve; });
  const manager = createManager({
    present: () => true, inkPresent: () => ink, unimumerPresent: () => ready,
    installUniMumer: async ({ signal, onProgress }) => {
      onProgress(63);
      start();
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  });
  const dialog = { async showMessageBox(_window, { detail, cancelId }) {
    assert.ok(detail.includes('Uni-MuMER') && detail.includes('Hugging Face') && detail.includes('1.70 GB'));
    assert.equal(cancelId, 0);
    return { response: 1 };
  } };
  const call = action => manager.manage(action, null, dialog);
  assert.equal((await call('unimumer-install')).status, 'requires-handwriting');
  ink = true;
  assert.equal((await call('unimumer-install-file')).status, 'invalid');
  const installing = call('unimumer-install');
  await started;
  assert.deepEqual(await call('unimumer-status'), { status: 'busy', percent: 63 });
  assert.equal((await call('formula-install')).status, 'other-transfer');
  await call('unimumer-cancel');
  assert.equal((await installing).status, 'cancelled');
  assert.equal((await call('unimumer-status')).status, 'missing');
  ready = true;
  assert.equal((await call('unimumer-status')).status, 'installed');
});
