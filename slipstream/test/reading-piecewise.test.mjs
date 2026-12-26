import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import piecewise from '../src/shared/piecewise.cjs';

const { readCases, atInput, checkpoints, questionPoints } = piecewise;
const part = String.raw;
const example = (rows, lhs = 'r(t)') => part`The fee in credits is
$$${lhs} = \begin{cases}${rows}\end{cases}$$`;

test('keeps row order, signed endpoints and the fallback inside an OCR display', () => {
  const text = part`A rate is given by \[ \mathrm { R a t e } ( t ) = \begin{cases}
  { 4 } & { \mathrm { i f } \ t \geq + 5 , } \\
  { 1 } & { \mathrm { i f } \ t \leq - 2 , } \\
  { t / 4 + 3 / 2 } & { \mathrm { o t h e r w i s e } } \\ \end{cases} \]`;
  const rule = readCases(text);
  assert.equal(rule.variable, 't');
  assert.deepEqual(rule.rows.map(r => [r.condition, r.expression]),
    [['t ≥ +5', '4'], ['t ≤ -2', '1'], ['otherwise', 't / 4 + 3 / 2']]);
  assert.deepEqual(checkpoints(rule).map(({ input, row, value }) => [input, row, value]),
    [['+5', 1, '4'], ['-2', 2, '1'], ['0', 3, '3/2']]);
  assert.deepEqual(atInput(rule, ' −1 '), { input: '-1', row: 3, value: '5/4' });
  assert.equal(atInput(rule, '2.00').value, '2');
});

test('strict boundaries leave a gap unless there is an explicit fallback', () => {
  const rows = part`-2, & \text{ if } t < 1.4\\ t & t > 1.4`;
  const rule = readCases(example(rows));
  assert.deepEqual(atInput(rule, '1.40'), { input: '1.40', row: 0, value: null });
  assert.deepEqual(atInput(rule, '1.401'), { input: '1.401', row: 2, value: '1401/1000' });
  assert.equal(atInput(rule, '1.399').value, '-2');
  assert.deepEqual(checkpoints(rule).map(p => p.input), ['1.4', '0']);
  const other = readCases(example(rows + part`\\ 8 & \text{otherwise}`));
  assert.equal(atInput(other, '1.4').value, '8');
  const exact = readCases(example(rows + part`\\ 7 & t = 1.4`));
  assert.equal(atInput(exact, '1.4').value, '7');
});

test('can identify the row without guessing the value of a symbolic expression', () => {
  const rule = readCases(example(part` t, & t > 0 \\ \beta * (\exp(t) - 1), & \text{if~} t \le 0`));
  assert.deepEqual(atInput(rule, '0'), { input: '0', row: 2, value: null });
  assert.deepEqual(checkpoints(rule).map(p => p.input), ['0']);
  assert.equal(atInput(rule, '0.125').value, '1/8');
});

test('never chooses a winner when multiple conditions match', () => {
  const rows = part`3 & t < 8 \\ 5 & t \ge 7 \\ 4 & \text{otherwise}`;
  const rule = readCases(example(rows));
  for (const input of ['7', '7.9'])
    assert.deepEqual(atInput(rule, input), { input, row: null, value: null, conflict: [1, 2] });
  assert.equal(atInput(rule, '8').value, '5');
  assert.equal(atInput(rule, '6').value, '3');
});

test('rejects unsupported domains and incomplete displays', () => {
  const rows = part`3 & t < 8 \\ 5 & t \ge 8`;
  for (const invalid of [
    example(rows, '3R(t)'), example(rows, 'r(x)'), example(rows, 'r(t, u)'),
    example(rows) + ' ' + example(rows), example(rows).replace('$$', '$'),
    example(rows).replace('end', 'stop'), example(rows).replace('3 &', '3 & text &'),
    example(rows).replace('t <', 's <'), example(rows).replace('< 8', '< 8.4.3'),
    example(rows).replace('< 8', '< 1 5'), example(rows).replace('< 8', '< 8t'),
    example(rows).replace('3 &', '$3 &'), example(rows).replace('t < 8', 'otherwise'),
    example(rows).replace('3 &', part`\href{x}{3} &`),
    example(rows).replace('3 &', part`\end{cases}3 &`),
    example(rows).replace('3 &', part`\def\stop{3} &`),
    example(rows).replace('3 &', '3% comment &'),
    'No display', 'ordinary text',
  ]) assert.equal(readCases(invalid), null, invalid);
  const rule = readCases(example(rows));
  for (const invalid of ['1.2.3', '--1', '1+2', '0x10', '', ' ', 'NaN', '1e4', 9, 'Infinity', '9'.repeat(99)])
    assert.equal(atInput(rule, invalid), null);
});

test('signed arithmetic stays exact and does not join broken digits', () => {
  const rule = expression => readCases(example(expression + part` & t \leq 1 \\ 2 & \text{otherwise}`));
  assert.equal(atInput(rule('-t/5 - 0.2'), '-1').value, '0');
  assert.equal(atInput(rule('t/4+1/5'), '-0.2').value, '3/20');
  assert.equal(atInput(rule('-1/3'), '-0.1').value, '-1/3');
  for (const expression of ['1 2', '3 .4', 't / 0', '3 / t', '2t', 't^2', 'u', 't / 1 2']) {
    assert.deepEqual(atInput(rule(expression), '0'), { input: '0', row: 1, value: null }, expression);
  }
});

test('recognises OCR spacing only when the bound is one printed math number', () => {
  const rows = part`t & \text{if}\: t < - 0 . 5\\ 1 & t \geq 1 2\\ 2 & \text{otherwise}`;
  const source = example(rows);
  assert.equal(readCases(source), null);
  const read = s => readCases(s, { imageReading: true });
  const rule = read(source);
  assert.deepEqual(checkpoints(rule).map(p => [p.input, p.row]), [['-0.5', 3], ['12', 2], ['0', 3]]);
  const display = formula => katex.renderToString(formula.split('$$')[1], { displayMode: true, output: 'html' });
  assert.equal(display(source), display(source.replace('- 0 . 5', '-0.5').replace('1 2', '12')));
  for (const change of [part`1\,2`, part`1\ 2`, '1~2', '1  2', '1 23', '1.2.1', '1\n2', '1 - 2']) {
    assert.equal(read(source.replace('1 2', change)), null, change);
  }
});

test('probes explicit question values in order, including negative decimals and two matching rows', () => {
  const rule = readCases(example(part` 1 & t < -1 \\ 2 & t \ge 5 \\ t/2 & \text{otherwise}`));
  const probes = q => questionPoints(rule, q).map(p => [p.input, p.row]);
  assert.deepEqual(probes('请代入 −0.5 和 0.5。'), [['-0.5', 3], ['0.5', 3]]);
  assert.deepEqual(probes('t = - 2 时算第 3 行吗？'), [['-2', 1]]);
  assert.deepEqual(probes('6 件和 7 件各收多少？'), [['6', 2], ['7', 2]]);
  assert.deepEqual(probes('负 3 和 +4 各用哪一行？零呢？'), [['-3', 1], ['+4', 3], ['0', 3]]);
  assert.deepEqual(probes('3 和 3.00 用的是同一条吗？'), [['3', 3]]);
  const conflict = readCases(example(part` 8 & t < 7 \\ 6 & t > 6`));
  assert.deepEqual(questionPoints(conflict, '6.3 怎么办？')[0].conflict, [1, 2]);
  for (const invalid of ['第 3 行', 'z=2', 's_2', '2/3', '3.2%', '2×3', '3万', '4e-6',
    '2 - 5', '3 至 5', '1,000', '1 2', '2:45', '第2段', '取2.3.4', '第(2)式']) {
    assert.deepEqual(questionPoints(rule, invalid), checkpoints(rule), invalid);
  }
});

test('supports decimal keyboard input without rounding values near the boundary', () => {
  const rule = readCases(example(part`1 & t < 0.5\\ 2 & t \geq 0.5`));
  assert.equal(atInput(rule, '．５').row, 2);
  assert.equal(atInput(rule, '-.5').row, 1);
  assert.equal(atInput(rule, '＋０．４９９９９９').row, 1);
  assert.equal(atInput(rule, '0.4999999'), null);
});
