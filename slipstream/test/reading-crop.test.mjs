import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustCrop, cropDescription, cropKey, cropHandles, middleCrop, startCrop, trackCrop,
} from '../src/shared/image-selection.mjs';

const size = { width: 1400, height: 400 };
const area = { x: 45, y: 80, width: 200, height: 90 };

test('moving a fixed size crop announces the new position in source pixels', () => {
  const { area: next } = cropKey({ key: 'ArrowLeft', shiftKey: true }, area, 'move', size);
  assert.equal(cropDescription(next), '距左 35，距上 80，宽 200，高 90 像素');
  assert.notEqual(cropDescription(next), cropDescription(area));
});

test('edge and corner edits keep opposite edges fixed in source pixels', () => {
  for (const part of cropHandles) {
    const next = adjustCrop(area, part, -7.2, 10.7, size);
    assert.equal(next.x, part.includes('w') ? 38 : 45);
    assert.equal(next.y, part.includes('n') ? 91 : 80);
    assert.equal(next.x + next.width, part.includes('e') ? 238 : 245);
    assert.equal(next.y + next.height, part.includes('s') ? 181 : 170);
    assert.deepEqual(adjustCrop(next, part, 7, -11, size), area);
  }
});

test('moving and adjusting stay inside the image and cannot invert a narrow selection', () => {
  for (const handle of [...cropHandles, 'move']) {
    for (const dx of [-10000, 0, 10000]) {
      for (const dy of [-10000, 0, 10000]) {
        const r = adjustCrop(area, handle, dx, dy, size);
        assert(r.width >= 6 && r.height >= 6 && r.x >= 0 && r.y >= 0);
        assert(r.x + r.width <= size.width && r.y + r.height <= size.height);
        if (handle === 'move') assert.deepEqual([r.width, r.height], [200, 90]);
      }
    }
  }
  assert.equal(adjustCrop(area, 'invalid', 10, 10, size), null);
  assert.equal(adjustCrop(area, 'move', NaN, 10, size), null);
});

function zoomed() {
  const viewport = {
    getBoundingClientRect: () => ({ left: 20, top: 40 }), clientWidth: 300, clientHeight: 150,
    clientLeft: 0, clientTop: 0, setPointerCapture: id => { assert.equal(id, 7); },
  };
  const rect = { left: -30, top: 20, width: 700, height: 200 };
  const picture = { getBoundingClientRect: () => ({ ...rect }) };
  const event = { clientX: 80, clientY: 105, pointerId: 7, button: 0, isPrimary: true,
    target: { closest: () => ({ dataset: { cropHandle: 's' } }) } };
  return { viewport, picture, event, rect };
}

test('pointer adjustments use the original scale and visible pixels even across several redraws', () => {
  const { viewport, picture, event, rect } = zoomed();
  const drag = startCrop(event, viewport, picture, area);
  const below = clientY => trackCrop({ ...event, type: 'pointerup', clientY }, drag, viewport, picture, size);
  assert.deepEqual(below(105), area);
  assert.equal(below(106).height, 92);
  assert.equal(below(112).height, 104);
  assert.equal(below(3000).height, 260, 'bottom stops at the visible frame, keeping the top where it was');
  rect.left -= 40;
  assert.equal(below(130), null, 'scrolling during a drag cannot silently change its origin');
});

test('a fresh selection still rejects tiny drags and non-primary pointers', () => {
  const { viewport, picture, event } = zoomed();
  assert.equal(startCrop({ ...event, button: 2 }, viewport, picture, area), null);
  const drag = startCrop({ ...event, target: null }, viewport, picture, area);
  assert.equal(trackCrop({ ...event, type: 'pointerup', clientY: 120 }, drag, viewport, picture, size), null);
});

test('keyboard starts in the visible part, then moves or adjusts either corner in source pixels', () => {
  const { viewport, picture } = zoomed();
  const r = middleCrop(viewport, picture, size);
  assert(r.x >= 100 && r.y >= 40 && r.x + r.width <= 700 && r.y + r.height <= 340);
  assert.equal(r.x + r.width / 2, 400);
  assert.equal(r.y + r.height / 2, 190);
  const key = (k, part, shiftKey = false) => cropKey({ key: k, shiftKey }, area, part, size);
  assert.equal(key('ArrowRight', 'move').area.x, 46);
  assert.equal(key('ArrowUp', 'move', true).area.y, 70);
  assert.equal(key(' ', 'move').part, 'nw');
  assert.equal(key(' ', 'nw').part, 'se');
  assert.equal(key(' ', 'se').part, 'move');
  assert.deepEqual(key('ArrowUp', 'nw').area, { ...area, height: 91, y: 79 });
  assert.deepEqual(key('ArrowRight', 'se').area, { ...area, width: 201 });
  assert.equal(key('Tab', 'move'), null);
  assert.equal(cropKey({ key: 'ArrowLeft', metaKey: true }, area, 'move', size), null);
});
