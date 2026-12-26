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
    'At least one and a quarter.', 'Take less than two and one half.', 'At most one in twelve.',
    'At most one in twenty-five.', 'Fewer than 3 in every 100.', 'It takes at least 2 and 1/4 hours.',
    'At most 5 parts per million.', 'Less than 2 percentage points.', 'Above one fifth.',
    'At least three quarters.', 'There may be more than 0.2 × 10 cells.', 'At least one in ten.', 'At least 1 in 10.',
    'Use at least 5,000.12.1 units.', 'Less than a dozen.', 'The target is at least 1 000 items.',
    'It cannot be greater than 10.', 'Require at least two dozen attempts.', 'At least 100 basis points.',
    'At most two million dollars.', 'Try at least one-half cup.', 'Less than two thirds.',
    'Use at most 5.5 x 10 points.', 'We need fewer than 10,000,000,000,000,000.',
    'Check http://example.org/above/ or use `n < 4`.', 'Not even close to greater than 7.',
  ]) assert.equal(match(source), null, source);
});

test('one local comparison cue cannot negate a later unrelated bound', () => {
  const source = 'Use no more than three boxes, each with fewer than eight parts.';
  const range = { phrase: 'fewer than eight', sign: '<', value: '8' };
  assert.deepEqual(match(source, range.phrase), range);
  assert.deepEqual(comparisonAt(source, '不超过八件'), range);
  assert.equal(match('At most four in a week.', 'four').sign, '≤');
  assert.equal(match('At least two and at most four.', 'two').sign, '≥');
  assert.equal(match('It cannot contain more than 2 or fewer than 9.', 'fewer than 9'), null);
  assert.equal(match('There is no evidence that fewer than 6 will work.', '6'), null);
});

test('give local translations a direction cue or a numeric strictness cue only for relevant prose', () => {
  assert.equal(limits.comparisonGuide('The second reading is colder than the first.'), 'direction');
  assert.equal(limits.comparisonGuide('Choose fewer than six voters.'), 'quantity');
  assert.equal(limits.comparisonGuide('We need at most two coats.'), 'quantity');
  for (const text of ['No direction here.', 'Use A rather than B.', 'Other than that.', 'See `fewer than 3`.', 'See https://example.test/more-than-2.'])
    assert.equal(limits.comparisonGuide(text), null, text);
});

test('notice a conflicting translated sign only when an explicit amount is unambiguous', () => {
  const text = 'Pack no more than two boxes, each weighing less than eight pounds.';
  const weight = { phrase: 'less than eight', sign: '<', value: '8' };
  assert.deepEqual(limits.boundaryConflicts(text, '最多两箱，每箱不超过八磅。'), [weight]);
  assert.deepEqual(limits.boundaryConflicts(text, '最多2箱，每箱不得超过 8 磅。'), [weight]);
  assert.deepEqual(limits.boundaryConflicts('Keep more than 60 percent.', '保留60%以上。'),
    [{ phrase: 'more than 60 percent', sign: '>', value: '60%' }]);
  assert.deepEqual(limits.boundaryConflicts('Sample at least 1.2% of cases.', '抽取少于1.2％的样本。'),
    [{ phrase: 'at least 1.2%', sign: '≥', value: '1.2%' }]);
  for (const [en, zh] of [
    [text, '不超过两箱，每箱小于八磅。'],
    [text, '最多2箱，每箱最多7磅。'],
    [text, '最多2箱，每箱最多八十磅。'],
    [text, '最多2箱，不能大于八百磅。'],
    [text, '每箱最多8磅，另一个数也是8。'],
    [text, '不是每箱最多八磅。'],
    [text, '最多两箱，每箱最多8.5磅。'],
    ['A sample of at least 10%.', '不超过10个。'],
    ['Take fewer than four.', '不要超过四分之一。'],
    ['Take fewer than four.', '不超过四万。'],
    ['Use fewer than 8 out of 10.', '最多8个。'],
    ['Above 3 on day 3.', '最多3个。'],
    ['Not more than 3.', '最多3个。'],
    ['At least 4.', '`少于4`'],
    ['Fewer than 4.', '不得少于5且少于4。'],
    ['Costs more than 80.', '不超过80–95。'],
    ['At least 1 item.', '低于1/2。'],
  ]) assert.deepEqual(limits.boundaryConflicts(en, zh), [], en + ' / ' + zh);
});
