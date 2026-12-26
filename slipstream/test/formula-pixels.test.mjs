import assert from 'node:assert/strict';
import test from 'node:test';
import { detectorInput, cropTensorData, detectorTensorData, coversSelection } from '../src/main/formula-pixels.js';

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

test('only skip extra tiles if every mark is strictly inside one confident region', () => {
  const size = { width: 43, height: 21 };
  const region = { x: 6, y: 3, w: 30, h: 13, score: .9 };
  const pixels = Buffer.alloc(size.width * size.height * 4 + 8, 1).subarray(4, -4).fill(255);
  pixels[(9 * size.width + 23) * 4] = 0;
  const covered = () => coversSelection(size, [region], () => pixels);
  assert(covered());
  // One near-white component in any channel must retain the full check,
  // even on the two-pixel inner rim of the detected rectangle.
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      for (let channel = 0; channel < 4; channel++) {
        const offset = 4 * (y * size.width + x) + channel;
        const before = pixels[offset];
        pixels[offset] = 254;
        assert.equal(covered(), x >= 8 && x < 34 && y >= 5 && y < 14);
        pixels[offset] = before;
      }
    }
  }
  assert.equal(coversSelection(size, [region], () => pixels.subarray(1)), false);
});

test('multiple, weak, clipped or very large regions keep the extra pass without copying pixels', () => {
  const size = { width: 1800, height: 360 };
  const box = { x: 44, y: 51, w: 1710, h: 260, score: .9 };
  const unread = () => assert.fail('unnecessary bitmap allocation');
  for (const boxes of [[], [box, box], [{ ...box, score: .49 }], [{ ...box, x: 0 }],
    [{ ...box, y: 100 }], [{ ...box, w: 3 }], [{ ...box, x: NaN }]]) {
    assert.equal(coversSelection(size, boxes, unread), false);
  }
  assert.equal(coversSelection({ width: 8000, height: 500 }, [box], unread), false);
});
