import assert from 'node:assert/strict';
import test from 'node:test';
import limits from '../src/shared/reading-limits.cjs';
const { comparisonAt } = limits;

test('a visible original phrase needs one boundary label, but translations and partial selections keep the source', () => {
  const bound = match('Choose at least eight records.', 'eight');
  const label = limits.describeComparison(bound, 'at least eight');
  assert.equal(label.detail, '≥ 8 · 含 8');
  assert.equal(label.note, '原文「at least eight」对应 ≥ 8，含 8');
  assert.equal(limits.describeComparison(bound, 'eight').detail, label.note);
  assert.equal(limits.describeComparison(bound).detail, label.note);
  assert.equal(limits.describeComparison(bound, 'at least eight', true).detail, '图中文字「at least eight」对应 ≥ 8，含 8');
  assert.equal(limits.describeComparison(match('above 3%'), 'above 3%').detail, '> 3% · 不含 3%');
});

function match(source, quote = source, last = false) {
  const start = last ? source.lastIndexOf(quote) : source.indexOf(quote);
  assert.notEqual(start, -1);
  return comparisonAt(source, quote, { start, end: start + quote.length });
}

test('a local reading aid uses the exact expression and strictness of the selected source', () => {
  for (const [snippet, sign, value] of [
    ['at least eight', '≥', '8'], ['no more than 40', '≤', '40'], ['more than 40', '>', '40'],
    ['AT MOST 0', '≤', '0'], ['less than or equal to zero', '≤', '0'], ['fewer than 3', '<', '3'],
    ['no fewer than 45', '≥', '45'], ['greater than or equal to 21', '≥', '21'],
    ['less than 2.5%', '<', '2.5%'], ['above 0.50', '>', '0.50'], ['below 0.05', '<', '0.05'],
    ['no less than 80 percent', '≥', '80%'], ['< 2,000', '<', '2,000'],
    ['fewer than 20 per cent', '<', '20%'], ['at least three percent', '≥', '3%'],
    ['≥ 65', '≥', '65'], ['<=12', '≤', '12'], ['>200', '>', '200'], ['>=0.03', '≥', '0.03'],
  ]) {
    assert.deepEqual(match('For size (' + snippet + ') only.', snippet), { phrase: snippet, sign, value }, snippet);
  }
  assert.deepEqual(match('Use this if n>20.', '20'), { phrase: '>20', sign: '>', value: '20' });
});

test('mark a whole boundary word or its value at this occurrence only', () => {
  const source = 'Under load, use at least 20 slots but fewer than 20 if idle.';
  assert.equal(match(source, '20').sign, '≥');
  assert.equal(match(source, '20', true).sign, '<');
  assert.equal(match(source, 'fewer than').sign, '<');
  assert.equal(match(source, '20 slots').sign, '≥');
  assert.equal(match(source, '2'), null);
  assert.equal(match(source, 'slots'), null);
  assert.equal(match(source), null);
  assert.equal(comparisonAt(source, '20', { start: 0, end: 2 }), null);
});

test('Chinese selections can check a unique value against the English, even if the translation is wrong', () => {
  const source = 'Use at least four booklets with no more than 25 pages.';
  assert.deepEqual(comparisonAt(source, '超过四本'), { phrase: 'at least four', sign: '≥', value: '4' });
  assert.deepEqual(comparisonAt(source, '低于25页'), { phrase: 'no more than 25', sign: '≤', value: '25' });
  assert.equal(comparisonAt(source, '超过四本，每本25页'), null);
  assert.equal(comparisonAt(source, '125页'), null);
  assert.equal(comparisonAt(source, '二十四本'), null);
  assert.equal(comparisonAt('There were 25 boxes. Order fewer than 25 items.', '25件'), null);
  assert.equal(comparisonAt('Try at most 0.25%.', '0.25'), null);
  assert.equal(comparisonAt('Use fewer than 25 pages.', '25%'), null);
  assert.equal(comparisonAt('Use at least one lock.', '一定锁上'), null);
  assert.equal(comparisonAt('Use at least four booklets.', '第四条'), null);
  assert.equal(comparisonAt('Pick at least nine marks.', '至少要挑选九个').value, '9');
  assert.equal(comparisonAt('Pick at least nine marks.', '最少九十个'), null);
  assert.equal(comparisonAt('Pick at least four marks.', '至少二十四个'), null);
  assert.equal(comparisonAt('Pick at least two marks.', '至少两个').value, '2');
  assert.equal(comparisonAt('Pick at least 9 marks.', '19个里面选9'), null);
  assert.equal(comparisonAt('Pick at least 10 marks.', '10-15'), null);
  assert.equal(comparisonAt('Use more than 20% of slots.', '20%').value, '20%');
});

test('skip quantities whose sign, magnitude, syntax or context may be misleading', () => {
  for (const source of [
    'Not less than 20 points.', "It isn't greater than 5.", 'It is not necessarily less than 15.',
    'Try at least 1/2 cup.', 'At most 4-6 days.', 'At least 1.5–2 hours.', 'At most 2 to 3 days.',
    'Use more than 50K.', 'Try at least 4 million units.', 'Less than one hundred.',
    'At most eight and a half hours.', 'At least twenty-one.', 'More than 1e-8.',
    'Use at least 3.11.2.', 'Use at least 12:45.', 'No more than $24.', 'Try more than 1 + 2.',
    'Use at least 1,50.', 'At least 2^3.', 'At least 25°C.', 'See https://ex.org/n>10 for details.',
    'Print `at most 2`.', 'Check $x > 20$ here.', 'Check \\(x > 20\\) now.',
    'Choose 2 -> 5.', 'a >> 4', 'A line with n>200ms.', '```\\nif n > 2:\\n```',
    'At least three quarters.', 'There may be more than 0.2 × 10 cells.', 'At least one in ten.', 'At least 1 in 10.',
    'Use at least 5,000.12.1 units.', 'Less than a dozen.', 'The target is at least 1 000 items.',
    'It cannot be greater than 10.', 'Require at least two dozen attempts.', 'At least 100 basis points.',
    'At most two million dollars.', 'Try at least one-half cup.', 'Less than two thirds.',
    'Use at most 5.5 x 10 points.', 'We need fewer than 10,000,000,000,000,000.',
    'Check http://example.org/above/ or use `n < 4`.', 'Not even close to greater than 7.',
  ]) assert.equal(match(source), null, source);
});
