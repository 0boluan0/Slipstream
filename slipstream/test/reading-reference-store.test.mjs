import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createReadingReferenceStore } from '../src/main/reading-reference-store.js';

test('undo restores definitions without replacing a newer document binding', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'slipstream-reference-undo-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = createReadingReferenceStore(directory);
  const sourceKey = 'a'.repeat(64);
  const original = await store.create('Original reading', sourceKey);
  const entry = await store.add(original.id, {
    symbol: 'n', meaning: 'Sample count', scope: '', evidence: '', source: '', origin: 'manual',
  });
  const removed = await store.removePaper(original.id);
  const newer = await store.create('Newer reading', sourceKey);

  await store.restorePaper(removed);

  const data = await createReadingReferenceStore(directory).read();
  assert.equal(data.activePaperId, original.id);
  assert.equal(data.papers.find((paper) => paper.id === newer.id).sourceKey, sourceKey);
  const restored = data.papers.find((paper) => paper.id === original.id);
  assert.equal(restored.sourceKey, undefined);
  assert.deepEqual(restored.entries, [entry]);
  assert.equal(removed.sourceKey, sourceKey, 'undo must not mutate its saved snapshot');
  await assert.rejects(store.restorePaper(removed), /reference-conflict/);
  assert.deepEqual(await store.read(), data, 'a duplicate undo leaves saved data unchanged');
});

test('undo preserves a document binding when no newer reading claimed it', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'slipstream-reference-undo-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = createReadingReferenceStore(directory);
  const sourceKey = 'b'.repeat(64);
  const original = await store.create('Original reading', sourceKey);
  await store.restorePaper(await store.removePaper(original.id));
  assert.equal((await store.read()).papers[0].sourceKey, sourceKey);
});
