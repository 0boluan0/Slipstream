import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestInkRegion } from '../src/main/reading-pin/ink-region.mjs';

// A label, two aligned dots and separate strokes with a detached superscript.
function sample({ dark = false, scale = 1, colon = true, clip = false, second = false } = {}) {
  const width = 420 * scale, height = 90 * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(dark ? 16 : 255);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  function mark(x, y, w, h) {
    for (let j = y * scale; j < (y + h) * scale; j++) {
      for (let i = x * scale; i < (x + w) * scale; i++) {
        const offset = (j * width + i) * 4;
        data.fill(dark ? 245 : 26, offset, offset + 3);
      }
    }
  }
  for (const x of [18, 31, 47, 64, 78, 98]) mark(x, 27, 6, 28);
  if (colon) {
    mark(115, 34, 6, 6);
    mark(115, 48, 6, 6);
  }
  mark(154, 23, 6, 41);
  mark(173, 11, 8, 11);
  mark(204, 36, 24, 5);
  mark(204, 48, 24, 5);
  mark(257, 29, 7, clip ? 61 : 26);
  mark(291, 21, 8, 40);
  if (second) {
    mark(240, 34, 5, 5);
    mark(240, 48, 5, 5);
    for (let x = 329; x <= 370; x += 16) mark(x, 19, 6, 38);
  }
  return { data, width, height };
}

const label = 'An example: ';
const before = '$s^2=ab$';
const target = { source: label + before, before, start: label.length };
test('the region includes both ends and a raised mark without including the label', () => {
  for (const scale of [1, 2]) for (const dark of [true, false]) {
    const image = sample({ scale, dark });
    const copy = image.data.slice();
    const rect = suggestInkRegion(target, image);
    assert.ok(rect);
    assert.ok(Object.values(rect).every(Number.isSafeInteger));
    assert.ok(rect.x > 120 * scale && rect.x < 154 * scale);
    assert.ok(rect.x + rect.width > 299 * scale && rect.x + rect.width <= image.width);
    assert.ok(rect.y >= 0 && rect.y < 11 * scale);
    assert.ok(rect.y + rect.height > 64 * scale && rect.y + rect.height <= image.height);
    assert.deepEqual(image.data, copy);
  }
});

test('leave manual selection available when the label, line or target is ambiguous', () => {
  for (const prefix of ['Plain text ', ': ', 'Two: labels: ', 'One line:\n', 'Title\nAnd: ']) {
    assert.equal(suggestInkRegion({ source: prefix + before, start: prefix.length, before }, sample()), null);
  }
  for (const source of [target.source + '\nmore', target.source + ' $b=1$', target.source + ' words', label + '$stale$']) {
    assert.equal(suggestInkRegion({ ...target, source }, sample()), null);
  }
  for (const image of [sample({ colon: false }), sample({ clip: true }), sample({ second: true }),
    { width: 1, height: 1, data: new Uint8Array(4) }, { width: 8000, height: 7000, data: null }]) {
    assert.equal(suggestInkRegion(target, image), null);
  }
});

test('only the trailing expression qualifies even if a label mentions a variable', () => {
  const prefix = 'Variable $q$: ';
  const source = prefix + before;
  assert.equal(suggestInkRegion({ source, start: 9, before: '$q$' }, sample()), null);
  assert.ok(suggestInkRegion({ source, start: prefix.length, before }, sample()));
  for (const bad of [null, { source: {}, start: 4, before }, { ...target, start: -1 }, { ...target, before: [] }]) {
    assert.equal(suggestInkRegion(bad, sample()), null);
  }
});
