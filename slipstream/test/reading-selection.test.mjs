import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import overlay from '../src/main/capture-overlay.js';
import screenshots from '../src/main/screenshot-service.js';

test('image mode skips the crop file while system OCR can still request it', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'reader-selection-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'crop.png');
  const png = readFileSync(new URL('../src/shared/reading-setup.png', import.meta.url));
  t.mock.method(overlay, 'selectRegion', async () => png);
  assert.deepEqual(await screenshots.captureReadingRegion(path, { inMemory: true }), png);
  assert.deepEqual(readdirSync(folder), []);
  const signal = AbortSignal.abort();
  for (const inMemory of [false, true]) {
    await assert.rejects(screenshots.captureReadingRegion(path, { signal, inMemory }), { isCancellation: true });
    assert.deepEqual(readdirSync(folder), []);
  }
  assert.equal(await screenshots.captureReadingRegion(path), path);
  assert.deepEqual(readFileSync(path), png);
});
