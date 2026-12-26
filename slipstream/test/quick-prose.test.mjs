import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agreedProse } from '../src/main/local-reader/prose.js';

function capture(text) {
  return { text, confidence: 1, blocks: text.split('\n').map((line, i) => ({
    text: line, confidence: 1, boundingBox: { x: .02, y: .7 - i * .28, w: .6, h: .2 },
  })) };
}

test('matching high-confidence readings preserve original words, punctuation, and counts', () => {
  for (const text of ['Changes are pending.\nLeave this window open.', 'Read 1,250 records.', 'selection bias']) {
    assert.equal(agreedProse(capture(text), capture(text), { formulas: [] }), text);
  }
});

test('math regions, uncertain reads, numeric disagreements and non-prose layouts take the image route', () => {
  const a = capture('Read 15 records.\nThe log is saved.');
  for (const detected of [{ formulas: [{ latex: 'a' }] }, { formulas: [], clippedBottomY: 0 }, null]) {
    assert.equal(agreedProse(a, a, detected), null);
  }
  const altered = (edit) => { const b = structuredClone(a); edit(b); return b; };
  for (const b of [capture('Read 16 records.\nThe log is saved.'), altered(b => b.blocks[0].confidence = .91),
    altered(b => b.blocks[1].boundingBox.x = .5), altered(b => b.blocks[1].boundingBox.y = .7),
    altered(b => b.blocks.pop()), altered(b => delete b.blocks[0].boundingBox), null]) {
    assert.equal(agreedProse(a, b, { formulas: [] }), null);
  }
  for (const text of ['Let y = z.', 'Assume x is given.', 'The pair belongs to ℝ.', 'v_1', '1,234', 'cost <= 5', '']) {
    assert.equal(agreedProse(capture(text), capture(text), { formulas: [] }), null);
  }
});
