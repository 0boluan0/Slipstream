import assert from 'node:assert/strict';
import test from 'node:test';
import { detectorInput, cropTensorData, detectorTensorData } from '../src/main/formula-pixels.js';

test('formula pixels preserve RGB channel order, interpolation and white margins', () => {
  const bgra = Uint8Array.of(3, 2, 1, 255, 15, 10, 5, 255);
  const input = detectorInput({ width: 2, height: 1 }, bgra);
  assert.deepEqual([input.width, input.height], [18, 17]);
  const plane = 800 * 800;
  const values = detectorTensorData(input.data);
  const pixel = (x, y) => [0, 1, 2].map(c => values[c * plane + y * 800 + x]);
  assert.deepEqual(pixel(0, 0), [1, 1, 1]);
  assert.deepEqual(pixel(799, 799), [1, 1, 1]);
  // Halfway between the two horizontal samples, very near the vertical centre.
  assert.deepEqual(pixel(400, 400), [6, 9, 12].map(x => Math.fround(x / 255)));
  const crop = new Uint8Array(384 * 384 * 4);
  crop.set(bgra);
  const normalized = cropTensorData(crop);
  for (const [index, value] of [1, 2, 3].entries()) {
    assert.equal(normalized[index * 384 * 384], Math.fround((value / 255 - .5) / .5));
  }
});

test('a long single line has a fixed transfer size even when its virtual margins dwarf the source', () => {
  const input = detectorInput({ width: 100000, height: 1 }, new Uint8Array(400000));
  assert.deepEqual([input.width, input.height], [108000, 54000]);
  assert.equal(input.data.byteLength, 800 * 800 * 3);
  assert.throws(() => detectorInput({ width: 2, height: 3 }, new Uint8Array(1)));
  assert.throws(() => cropTensorData(new Uint8Array(10)));
  assert.throws(() => detectorTensorData(new Uint8Array(10)));
});
