import test from 'node:test';
import assert from 'node:assert/strict';
import math from '../src/shared/reading-math.cjs';
const { mathRanges, isMathOnly } = math;
import { createReadingProcessor } from '../src/main/reading-service.js';
import { sameMath } from '../src/main/reading-image.js';

test('whitespace inside the boundary does not hide a TeX equation or shift selection offsets', async () => {
  const formula = '$ C_{k}=\\frac{\\sum_{i=1}^k v_i}{k} $';
  const excerpt = 'For nonempty groups,\n\n' + formula + '.\nNext line.';
  const ranges = mathRanges(excerpt);
  assert.equal(ranges.length, 1);
  const [span] = ranges;
  assert.equal(excerpt.slice(span.start, span.end), formula);
  assert.equal(span.tex, formula.slice(1, -1));
  assert.equal(span.display, true);
  assert.equal(mathRanges('The value ' + formula + ' is positive.')[0].display, false);
  assert(isMathOnly(formula));
  assert(!sameMath(formula, formula.replace('v_i', 'v_j')));
  const read = createReadingProcessor(async (...args) => {
    assert.equal(JSON.parse(args[4]).translationExcerpt, 'For nonempty groups,\n\n[[SLIPSTREAM_MATH_0]].\nNext line.');
    return JSON.stringify({ translation: '对于非空组，\n\n[[SLIPSTREAM_MATH_0]]。\n下一行。', terms: [] });
  });
  const result = await read({ text: excerpt, settingsSnapshot: { activeBackend: 'on_device' }, withTerms: true });
  assert(result.translation.includes(formula));
});

test('dollar amounts, shell snippets and prose stay text, including near real TeX', () => {
  for (const source of ['US$ 15 and US$ 20', '$ 42 $', 'price $ 4.50 + $ 1.20', 'Set $ MAX_SIZE $', 'Pay $ 7 for item_x or $ 9 for both', '$ shell $', '$  $',
    '\\$ v_{i} \\$', '$ x\n+ y $', String.fromCharCode(96) + '$ u_i $' + String.fromCharCode(96)]) {
    assert.deepEqual(mathRanges(source), []);
  }
  const source = 'From $ 15 to $ 20, for $ a_k $ only.';
  assert.deepEqual(mathRanges(source).map(range => range.tex), [' a_k ']);
});
