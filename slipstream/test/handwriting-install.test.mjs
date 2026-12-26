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
