import test from 'node:test';
import assert from 'node:assert/strict';
import math from '../src/shared/reading-math.cjs';
const { mathRanges, isMathOnly } = math;
import { createReadingProcessor } from '../src/main/reading-service.js';
import { sameMath } from '../src/main/reading-image.js';

test('preserve a coefficient multiplying a parenthesized difference without absorbing currency or a price range', () => {
  for (const literal of ['$2 ( N - 1 )$', '$3(x-y)$', '$0.25(1 - p)$', '$10(θ−3)$']) {
    const source = 'Take ' + literal + ' samples and add $b$.';
    const spans = mathRanges(source);
    assert.deepEqual(spans.map(r => source.slice(r.start, r.end)), [literal, '$b$']);
    assert.ok(!sameMath(source, source.replace(literal, literal.replace(/[-−]/u, '+'))));
  }
  for (const source of ['$5 - $15', 'Cost $2 (tax-free) or $4', '$8 (A-B)$12',
    '$3 (4-8)$', 'The first $15 (A) and the next $10 (B).', '$2.50 (N-1 items) $4.50']) {
    assert.deepEqual(mathRanges(source), [], source);
  }
});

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

test('a padded letter in a screenshot needs the same variable in a display equation', () => {
  const source = 'As $ p $ varies, $ z $ might be omitted.\n$$F(p) = p(1-p)$$';
  const standard = mathRanges(source);
  assert.equal(standard.length, 1);
  const ranges = math.imageMathRanges(source);
  assert.equal(ranges.length, 2);
  assert.deepEqual(ranges[0], { start: 3, end: 8, tex: ' p ', display: false });
  assert.equal(source.slice(ranges[0].start, ranges[0].end), '$ p $');
  assert.deepEqual(ranges[1], standard[0]);
  for (const fragment of ['US$ p $', '$ p $20', '$p $', '$ print $', '$ P $', '\\$ p $',
    '$ p $value', '$ p $5 and $ 6 $', '`$ p $`', '$ n $']) {
    const text = fragment + '\n$$f(p) = p + \\sin(q)$$';
    assert.deepEqual(math.imageMathRanges(text), mathRanges(text), text);
  }
});

test('display-only image equations preserve original code units without changing math validation', () => {
  const common = 's_j = p_j^T v + b_j';
  const text = '测量 📐，' + common + '。另有 q_{2}=t_{1}^{2} + 3.';
  const ranges = math.imageMathRanges(text);
  assert.deepEqual(ranges.map(item => item.tex), [common, 'q_{2}=t_{1}^{2} + 3']);
  for (const range of ranges) {
    assert.equal(text.slice(range.start, range.end), range.tex);
    assert.equal(range.display, false);
  }
  assert.deepEqual(mathRanges(text), []);
  assert.equal(isMathOnly(common), false);
  assert.deepEqual(math.imageMathRanges('already $' + common + '$'), mathRanges('already $' + common + '$'));
});

test('ordinary names, incomplete expressions, prices and code cannot acquire guessed typesetting', () => {
  for (const text of ['item_x = file_x', 's_j', 's_j = p', 's_j = p_j^', 's_j = p_j^2 +', 's_j = p_j^2.png',
    's_j = p_j^2 /tmp/a', 'FLAG_J = p_j^2', '/root/s_j = q_i^T', 'a_2 = b_3', 's_j == p_i^2',
    'values at $4, s_j = p_j^T v and $20', 'https://host/s_j=p_j^2', 'a_10 = b_20^T',
    '`s_j = p_j^T v`', '```\ns_j = p_j^2\n```', 'r_j = p_j^T v;', 's_j = arr[i] * j']) {
    assert.deepEqual(math.imageMathRanges(text), mathRanges(text), text);
  }
});
