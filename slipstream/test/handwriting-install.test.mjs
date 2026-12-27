import assert from 'node:assert/strict';
import test from 'node:test';
import { createManager } from '../src/main/local-reader/manager.js';

test('the handwritten option is separate, requires the regular pack and accepts no external source', async () => {
  let present = false, available = false, confirmations = 0, transfers = 0;
  const manager = createManager({
    present: () => present,
    install: () => assert.fail('the optional transfer cannot replace the reader'),
    inkPresent: () => available,
    installInk: async () => { transfers++; available = true; },
  });
  const status = async () => (await manager.manage('handwriting-status')).status;
  const dialog = { showMessageBox: async (_window, { detail, buttons, cancelId, defaultId }) => {
    assert.match(detail, /PaddleOCR/u);
    assert.match(detail, /1.82 GB/u);
    assert.match(detail, /Hugging Face/u);
    assert.equal(buttons.length, 2);
    assert.equal(defaultId, cancelId);
    return { response: confirmations++ };
  } };
  assert.equal((await manager.manage('handwriting-install', null, dialog)).status, 'requires-reader');
  assert.equal((await manager.manage({ action: 'handwriting-install', file: '/tmp/custom' })).status, 'invalid');
  assert.equal(confirmations, 0);
  present = true;
  assert.equal(await status(), 'missing');
  assert.equal((await manager.manage('handwriting-install', null, dialog)).status, 'cancelled');
  assert.equal(transfers, 0);
  assert.equal((await manager.manage('handwriting-install', null, dialog)).status, 'installed');
  assert.equal(await status(), 'installed');
  assert.equal(transfers, 1);
});

test('status, progress and cancellation belong to the requested pack and quitting waits for cleanup', async () => {
  const dialog = { showMessageBox: async () => ({ response: 1 }) };
  const staging = Promise.withResolvers();
  let active;
  const manager = createManager({
    present: () => true, inkPresent: () => false,
    installInk: async ({ signal, onProgress }) => {
      active = signal;
      onProgress(64);
      await staging.promise;
      signal.throwIfAborted();
    },
  });
  const job = manager.manage('handwriting-install', null, dialog);
  await Promise.resolve();
  assert.equal((await manager.manage('status')).status, 'installed');
  assert.equal((await manager.manage('handwriting-status')).percent, 64);
  assert.equal((await manager.manage('handwriting-install', null, dialog)).status, 'busy');
  await manager.manage('cancel');
  assert.equal(active.aborted, false);
  await manager.manage('handwriting-cancel');
  assert.equal(active.aborted, true);
  assert(manager.cancel() instanceof Promise);
  staging.resolve();
  assert.equal((await job).status, 'cancelled');
  assert.equal((await manager.manage('handwriting-status')).status, 'missing');
  assert.equal((await manager.manage('status')).status, 'installed');
});

test('formula weights require both local packs, their own confirmation and cancellation', async () => {
  let base = false, ink = false, formula = false, attempts = 0, active;
  const hold = Promise.withResolvers();
  const manager = createManager({
    present: () => base, inkPresent: () => ink, formulaPresent: () => formula,
    install: () => assert.fail(), installInk: () => assert.fail(),
    installFormula: async ({ signal, onProgress }) => {
      active = signal;
      onProgress(43);
      await hold.promise;
      signal.throwIfAborted();
      formula = true;
    },
  });
  const prompt = { showMessageBox: async (_window, options) => {
    const { detail, cancelId, defaultId } = options;
    assert.match(detail, /Hugging Face/u);
    assert.match(detail, /GLM-OCR/u);
    assert.match(detail, /1\.44 GB/u);
    assert.equal(cancelId, defaultId);
    return { response: attempts++ ? 1 : 0 };
  } };
  const install = () => manager.manage('formula-install', null, prompt);
  for (const invalid of ['formula-', 'formula-handwriting-install', 'formula-install-file',
    { action: 'formula-install' }, ['formula-install'], 'constructor-status', null]) {
    assert.equal((await manager.manage(invalid)).status, 'invalid');
  }
  assert.equal((await install()).status, 'requires-reader');
  base = true;
  assert.equal((await install()).status, 'requires-handwriting');
  ink = true;
  assert.equal((await install()).status, 'cancelled');
  assert.equal(active, undefined);
  const pending = install();
  await Promise.resolve();
  assert.deepEqual(await manager.manage('formula-status'), { status: 'busy', percent: 43 });
  assert.equal((await manager.manage('handwriting-status')).status, 'installed');
  assert.equal((await manager.manage('handwriting-install')).status, 'other-transfer');
  await manager.manage('handwriting-cancel');
  assert(!active.aborted);
  await manager.manage('formula-cancel');
  assert(active.aborted);
  const cleanup = manager.cancel();
  hold.resolve();
  await cleanup;
  assert.equal((await pending).status, 'cancelled');
  assert.equal((await manager.manage('formula-status')).status, 'missing');
  assert.equal((await install()).status, 'installed');
  assert.equal((await manager.manage('formula-status')).status, 'installed');
  assert.equal(attempts, 3);
});
