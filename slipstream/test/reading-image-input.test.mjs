import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cropPixels } from '../src/renderer/utils/imageSelection.mjs';
import { imageForReading } from '../src/main/reading-image-input.js';

const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local', screenshotReadingMode: 'image' };
const destination = { backend: 'on_device', model: 'local', endpoint: '' };
const bytes = await readFile(new URL('../src/shared/reading-setup.png', import.meta.url));
const url = data => 'data:image/png;base64,' + data.toString('base64');
const native = { createFromBuffer: buffer => ({
  isEmpty: () => false, getSize: () => ({ width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }),
  toDataURL: () => 're-encoded pixels',
}) };

test('a paste is validated against the processing choice, dimensions and image bytes before opening', () => {
  const payload = { image: url(bytes), destination };
  assert.equal(imageForReading(payload, settings, native).image, 're-encoded pixels');
  for (const change of [{ activeBackend: 'openai' }, { activeModel: 'changed' },
    { screenshotReadingMode: 'local' }, { setupMode: 'unconfigured' }]) {
    assert.throws(() => imageForReading(payload, { ...settings, ...change }, native), /reading-destination-changed/);
  }
  const changed = { ...settings, activeBackend: 'custom', customEndpointUrl: 'https://new.example' };
  assert.throws(() => imageForReading({ ...payload, destination: { ...destination, backend: 'custom', endpoint: 'https://old.example' } },
    changed, native), /reading-destination-changed/);
  const huge = Buffer.from(bytes);
  huge.writeUInt32BE(300000, 16);
  for (const image of [url(huge), url(bytes.subarray(0, 12)), 'file:///a.png', null]) {
    assert.throws(() => imageForReading({ ...payload, image }, settings, { createFromBuffer: () => assert.fail('decoded too early') }),
      /reading-invalid-image|reading-image-too-large/);
  }
});

test('a reversed drag or a pointer beyond the preview keeps only selected physical pixels', () => {
  const box = { left: 20, top: 50, width: 200, height: 100 };
  const image = { width: 1000, height: 400 };
  assert.deepEqual(cropPixels({ x: 190, y: 120 }, { x: 40, y: 70 }, box, image), { x: 100, y: 80, width: 750, height: 200 });
  assert.deepEqual(cropPixels({ x: 0, y: 100 }, { x: 350, y: 420 }, box, image), { x: 0, y: 200, width: 1000, height: 200 });
  assert.equal(cropPixels({ x: 121, y: 120 }, { x: 121, y: 120 }, box, image), null);
});
