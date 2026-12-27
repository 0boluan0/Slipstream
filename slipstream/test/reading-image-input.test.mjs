import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { cropPixels } from '../src/shared/image-selection.mjs';
import { takeReadingImage } from '../src/renderer/utils/readingTransfer.mjs';
import { imageForReading } from '../src/main/reading-image-input.js';

const settings = { setupMode: 'full', activeBackend: 'on_device', activeModel: 'local', screenshotReadingMode: 'image' };
const destination = { backend: 'on_device', model: 'local', endpoint: '' };
const bytes = await readFile(new URL('../src/shared/reading-setup.png', import.meta.url));
const url = data => 'data:image/png;base64,' + data.toString('base64');
const native = { createFromBuffer: buffer => ({
  isEmpty: () => false, getSize: () => ({ width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }),
  toDataURL: () => 're-encoded pixels',
}) };

test('a transfer leaves text alone, previews one image, and never guesses which file to use', () => {
  const file = { type: 'image/png' };
  for (const source of ['clipboardData', 'dataTransfer']) {
    let prevented = 0;
    const action = (files, enabled = true, textOnly = false) => takeReadingImage({
      [source]: { files }, preventDefault: () => { prevented++; },
    }, { enabled, textOnly });
    assert.equal(action(undefined), null);
    assert.equal(action([]), null);
    assert.equal(prevented, 0);
    assert.equal(action([file]).file, file);
    const multiple = action([file, file]);
    assert.equal(multiple.file, undefined);
    assert.match(multiple.hint, /一张/);
    assert.match(action([file], false, true).hint, /文字/);
    assert.equal(action([file], false), null, 'a busy reader does not replace the current preview');
    assert.equal(prevented, 4, 'never navigate the reader to a dropped file');
  }
});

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

test('a magnified drag cannot include pixels under the preview controls or scrollbars', () => {
  const surface = { left: -180, top: -30, width: 800, height: 400 };
  const visible = { left: 20, top: 70, right: 420, bottom: 270 };
  const image = { width: 1600, height: 800 };
  assert.deepEqual(cropPixels({ x: 120, y: 120 }, { x: 830, y: 550 }, surface, image, visible),
    { x: 600, y: 300, width: 600, height: 300 });
  assert.deepEqual(cropPixels({ x: 120, y: 120 }, { x: -30, y: 0 }, surface, image, visible),
    { x: 400, y: 200, width: 200, height: 100 });
});

test('only an intentional image-enabled clipboard read without text can open a local preview', async () => {
  const { addClipboardPreview } = await import('../src/main/reading-image-input.js');
  const { normalizeCaptureIngressEvent } = await import('../src/main/capture-ingress-registry.js');
  const { normalizeClipboardPayload } = await import('../src/renderer/hooks/clipboardPayload.mjs');
  const { classifyClipboardReadAttempt } = await import('../src/renderer/utils/clipboardReadAttempt.mjs');
  let reads = 0;
  const clipboard = {
    availableFormats: () => ['image/png'],
    readImage: () => {
      reads++;
      return { isEmpty: () => false, getScaleFactors: () => [1, 2], getSize: () => ({ width: 300, height: 80 }),
        toPNG: ({ scaleFactor }) => { assert.equal(scaleFactor, 2); return bytes; } };
    },
  };
  const empty = { source: 'shortcut', text: '', error: 'Empty text' };
  for (const [payload, prefs] of [
    [{ ...empty, source: 'monitor' }, settings], [{ ...empty, text: 'the selected sentence' }, settings],
    [{ ...empty, originalLength: 3 }, settings], [{ ...empty, truncated: true }, settings],
    [empty, { ...settings, setupMode: 'unconfigured' }], [empty, { ...settings, screenshotReadingMode: 'text' }],
  ]) assert.equal(addClipboardPreview(payload, prefs, clipboard), payload);
  assert.equal(reads, 0);
  const preview = addClipboardPreview(empty, settings, clipboard);
  assert.equal(preview.error, undefined);
  assert.equal(reads, 1);
  const relay = payload => normalizeClipboardPayload(normalizeCaptureIngressEvent({
    channel: 'clipboard:text-changed', payload,
  }).payload);
  assert.deepEqual(relay(preview).previewPng, bytes);
  assert.equal(relay({ ...preview, source: 'monitor' }).previewPng, undefined);
  assert.equal(relay({ ...preview, text: 'explicit text' }).previewPng, undefined);
  assert.equal(relay({ ...preview, previewPng: 'data:' }).previewPng, undefined);
  const manual = addClipboardPreview({ source: 'manual-read', text: '' }, settings, clipboard);
  assert.equal(classifyClipboardReadAttempt(manual, 1, 1).status, 'preview');
  assert.equal(classifyClipboardReadAttempt(manual, 1, 2).status, 'stale');
  assert.equal(addClipboardPreview(empty, settings, { ...clipboard, availableFormats: () => ['text/plain'] }), empty);
  assert.equal(addClipboardPreview(empty, settings, { ...clipboard, readImage: () => { throw Error('clipboard in use'); } }), empty);
  const huge = addClipboardPreview(empty, settings, { ...clipboard, readImage: () => ({
    ...clipboard.readImage(), getSize: () => ({ width: 4000, height: 2000 }),
    toPNG: () => assert.fail('oversize raster encoded'),
  }) });
  assert.equal(huge.previewPng, undefined);
  assert.equal(huge.imageError, 'too-large');
});

test('manual clipboard reads prefer the full text record and only inspect images on request', async () => {
  const { readManualClipboard } = await import('../src/main/reading-image-input.js');
  const { DEFAULTS } = await import('../src/shared/constants.cjs').then(module => module.default);
  const store = { isStoreReady: () => true, getAllSettings: () => settings };
  let text = ' '.repeat(DEFAULTS.MAX_TEXT_LENGTH - 1) + '🧭';
  let formatReads = 0;
  const clipboard = { readText: () => text, availableFormats() { formatReads++; return []; } };
  const result = readManualClipboard(clipboard, store, { image: true });
  assert.deepEqual(result, { text: text.slice(0, -2), truncated: true, originalLength: text.length });
  text = '';
  readManualClipboard(clipboard, store);
  readManualClipboard(clipboard, { isStoreReady: () => false }, { image: true });
  assert.equal(formatReads, 0);
  readManualClipboard(clipboard, store, { image: true });
  assert.equal(formatReads, 1);
});

test('reselecting inside a card exports only a strict nonempty subrectangle with the same destination', async () => {
  const { cropForReading } = await import('../src/main/reading-image-input.js');
  const image = url(bytes);
  const region = { x: 3, y: 5, width: 54, height: 24 };
  const cropped = { isEmpty: () => false, getSize: () => ({ width: 54, height: 24 }), toDataURL: () => 'selected pixels' };
  const exports = [];
  const reader = { createFromBuffer: input => ({ ...native.createFromBuffer(input),
    toDataURL: () => assert.fail('must not encode the entire image'),
    crop: bounds => { exports.push(bounds); return cropped; } }) };
  const source = { image, destination };
  for (const invalid of [null, undefined, {}, { x: 1.5 }, { x: -1 }, { width: 0 }, { x: Infinity }, { height: 5 },
    { y: 9000000000 }, { width: bytes.readUInt32BE(16) }, { height: 500000 },
    { x: 0, y: 0, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }]) {
    assert.throws(() => cropForReading(source, invalid && Object.keys(invalid).length ? { ...region, ...invalid } : invalid,
      settings, reader), /reading-invalid-crop/u);
  }
  assert.throws(() => cropForReading(source, region, { ...settings, activeModel: 'other' }, reader),
    /reading-destination-changed/u);
  assert.equal(exports.length, 0);
  assert.deepEqual(cropForReading(source, { ...region, image: 'ignored', extra: true }, settings, reader),
    { image: 'selected pixels', decoded: cropped });
  assert.deepEqual(exports, [region]);
});
