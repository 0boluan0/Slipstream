import assert from 'node:assert/strict';
import test from 'node:test';
import navigation from '../src/main/reading-pin/comparison-view.js';

const { answerStep } = navigation;

test('scroll in the space left by the excerpt and keep one line of context', () => {
  assert.equal(answerStep(290, 123, 28, 0), 95);
  assert.equal(answerStep(24, 123, 28, 95), 24);
  assert.equal(answerStep(290, 36, 28, 0), 28);
  assert.equal(answerStep(290, 22, 28, 40), 22);
});

test('show a way back only after scrolling, with no paging for subpixel overflow', () => {
  assert.equal(answerStep(0.5, 110, 28, 0), 0);
  assert.equal(answerStep(-50, 110, 28, 0), 0);
  assert.equal(answerStep(0.5, 110, 28, 35.5), -35.5);
  assert.equal(answerStep(301, 0, 28, 0), 0);
});
