import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import ink from '../src/shared/ink-symbols.cjs';

const expression = tex => '\\[' + tex + '\\]';
function identify(tex) {
  const parsed = ink.identify(expression(tex));
  assert.ok(parsed, tex);
  for (const { start, end, raw } of parsed.tokens) assert.equal(parsed.source.slice(start, end), raw);
  assert.doesNotThrow(() => katex.renderToString(parsed.tagged, { trust: false, strict: 'error' }));
  return parsed;
}

test('edits by source position distinguish identical numerator and denominator, adjacent control words and indices', () => {
  const p = identify(String.raw`\frac{x_{3}}{x_{3}}`);
  assert.deepEqual(p.tokens.map(t => t.raw), ['x', '3', 'x', '3']);
  const next = (id, s, level) => ink.change(p, id, s, level);
  assert.equal(next(2, 'X'), expression(String.raw`\frac{x_{3}}{X_{3}}`));
  assert.equal(next(3, '4'), expression(String.raw`\frac{x_{3}}{x_{4}}`));
  assert.equal(next(1, 'b', 'base'), expression(String.raw`\frac{xb}{x_{3}}`));
  assert.equal(next(3, '3', 'super'), expression(String.raw`\frac{x_{3}}{x^{3}}`));
  assert.equal(next(3, 'ω', 'sub'), expression(String.raw`\frac{x_{3}}{x_{\omega}}`));
  const a = identify('vt');
  assert.equal(ink.change(a, 0, 'θ'), expression(String.raw`\theta t`));
  assert.equal(ink.change(a, 1, 'K', 'sub'), expression('v_{K}'));
  assert.equal(ink.change(identify(String.raw`\mu\nu`), 1, 'y'), expression(String.raw`\mu y`));
  assert.equal(ink.change(identify('t^2'), 1, '12'), expression('t^{12}'));
});

test('isolated symbols include numbers, Greek letters, signs, and matrix entries but no formatting or environment names', () => {
  const a = identify(String.raw`\sqrt{v^{2}+u^2}\leq\delta`);
  assert.deepEqual(a.tokens.map(t => t.label), ['v', '2', '+', 'u', '2', '≤', 'δ']);
  assert.equal(ink.change(a, 5, '≥'), expression(String.raw`\sqrt{v^{2}+u^2}\geq\delta`));
  const b = identify(String.raw`\begin{pmatrix}A & 0\\-1& B\end{pmatrix}`);
  assert.deepEqual(b.tokens.map(t => t.label), ['A', '0', '−', '1', 'B']);
  assert.equal(ink.change(b, 0, 'Φ'), expression(String.raw`\begin{pmatrix}\Phi & 0\\-1& B\end{pmatrix}`));
  const c = identify(String.raw`\int_{0}^{\infty}\sin(t)\,dt`);
  assert.deepEqual(c.tokens.map(t => t.label), ['0', '∞', 't', 'd', 't']);
  const d = ink.identify('  $$r=2.7$$  ');
  assert.equal(ink.change(d, 2, '7'), '  $$r=7$$  ');
  assert.equal(ink.change(d, 1, '≈'), '  $$r\\approx2.7$$  ');
});

test('large operators can be corrected without changing symbol order for reading questions', () => {
  const source = expression(String.raw`\int_{a}^{b}g(x)\,dx`);
  const parsed = ink.editable(source);
  assert.equal(parsed.tokens[0].label, '∫');
  assert.equal(ink.change(parsed, 0, '∮'), expression(String.raw`\oint_{a}^{b}g(x)\,dx`));
  assert.equal(ink.identify(source).tokens[0].label, 'a');
  for (const [glyph, code] of [['∬', 'iint'], ['∑', 'sum'], ['∏', 'prod'], ['⋃', 'bigcup'], ['⋂', 'bigcap']]) {
    const next = ink.change(ink.editable(expression('Pa')), 0, glyph);
    assert.equal(next, expression('\\' + code + ' a'));
    assert.deepEqual(ink.editable(next).tokens.map(t => t.label), [glyph, 'a']);
  }
  assert.equal(ink.change(parsed, 0, '\\def'), null);
});

test('unknown markup and ambiguous edits stay in the full editor', () => {
  for (const tex of [String.raw`\href{https://example.org}{x}`, String.raw`\def\x{y}\x`, String.raw`\color{red}m`,
    String.raw`\textcolor{#9f4801}{a}`, String.raw`\htmlData{key=abc}{x}`, String.raw`\text{input}x`,
    String.raw`\frac12`, 'x^23', 'a%text', 'a'.repeat(100), 'x+{y']) {
    assert.equal(ink.identify(expression(tex)), null, tex);
  }
  for (const input of ['$$a$$ and $$x$$', '$a$', 'A formula $$a=b$$', 0, null]) assert.equal(ink.identify(input), null);
  const p = identify('a+b');
  for (const s of [undefined, '', '\\\\', String.raw`\frac`, 'a+b', '1.2.3', ')', '{}', '<img>', 'q q', 'x\nz']) {
    assert.equal(ink.change(p, 0, s), null);
  }
  assert.equal(ink.change(p, 10, 'x'), null);
  assert.equal(ink.change(p, 2, 'x', 'script'), null);
  assert.equal(ink.change(p, 0, 'x', 'sub'), null);
  assert.equal(ink.change(identify('X_{pq}'), 1, 'Q', 'super'), null);
  assert.equal(ink.change(identify('x^2_3'), 2, '4', 'super'), null);
  for (const tex of ['v_{i}^k', 'v_{i} ^k', 'v^k_i']) {
    assert.equal(ink.change(identify(tex), 1, 'p', 'base'), null, 'keep the other index attached to its original base');
  }
});

test('an alternate draft needs a meaningful visible change and valid, isolated math', () => {
  const first = expression(String.raw`\frac{U}{V}`);
  for (const other of [first, expression(String.raw`\tfrac{U}{V}`), String.raw`$$ \frac{U}{ V } $$`,
    'not math', 'x $a$', first + first, '', null]) {
    assert.equal(ink.distinct(first, other), false);
  }
  for (const tex of [String.raw`\frac{u}{V}`,String.raw`\frac{V}{U}`,String.raw`\frac{U}{V_0}`]) {
    assert.equal(ink.distinct(first, expression(tex)), true);
  }
});

test('mark separate disagreements without highlighting matching signs or the unchanged part of a script', () => {
  const changed = (a, b) => ink.differences(identify(a), identify(b));
  assert.deepEqual(changed('R=q_{12k}+1', 'K=q_{12}k+1'), [0, 4]);
  assert.deepEqual(changed('K=q_{12}k+1', 'R=q_{12k}+1'), [0, 4]);
  assert.deepEqual(changed('a_2+b+c', 'a^2+b+x'), [1, 5]);
  assert.deepEqual(changed('P(x)+1', 'P(tx)+1'), []);
  assert.deepEqual(changed('u+v+w', 'u+w'), [2, 3]);
  assert.deepEqual(changed('a+b', 'a+b'), []);
});

test('switching a lone index back to the line only changes the targeted term', () => {
  const p = identify('Z_{2}a');
  assert.equal(ink.change(p, 1, 'θ', 'base'), expression(String.raw`Z\theta a`));
  for (const value of [String.raw`\frac{a}x`, String.raw`\dfrac{12}k`, 'a^ 5', 'b_ 3']) {
    assert.equal(ink.identify(expression(value)), null, 'do not change ungrouped operands accidentally');
  }
  assert.equal(ink.change(identify('x_{ab}'), 2, 'p'), expression('x_{ap}'));
  assert.equal(ink.change(identify('x_{ab}'), 2, 'p', 'base'), null);
});

test('the reader can check the size of a small rectangular array and split decimal-looking rows without touching other numbers', () => {
  const source = String.raw`$$M_{2}=0.6\begin{bmatrix} 0.2 \\ -3.40 \\ 11.1 \end{bmatrix}$$`;
  const grid = ink.matrixShape(source);
  assert.equal(grid.rows, 3);
  assert.equal(grid.columns, 1);
  assert.equal(grid.separate, String.raw`$$M_{2}=0.6\begin{bmatrix} 0 & 2 \\ -3 & 40 \\ 11 & 1 \end{bmatrix}$$`);
  assert.deepEqual(ink.matrixShape(grid.separate), { rows: 3, columns: 2, separate: null });
  assert.ok(ink.identify(grid.separate));
  assert.equal(ink.matrixShape(String.raw`\[\begin{pmatrix} u & v \\ a & b \end{pmatrix}\]`).columns, 2);
});

test('offer no matrix edit for mixed entries, multiple arrays, unsupported code or isolated numbers', () => {
  for (const tex of [
    'a=2.3', '\\binom{2.4}{5.9}', '\\begin{matrix}1&2\\\\0\\end{matrix}',
    '\\begin{bmatrix}2.1\\\\0.9\\end{pmatrix}',
    '\\begin{pmatrix}6.1\\\\a\\end{pmatrix}', '\\begin{matrix}7.3\\end{matrix}',
    '\\begin{bmatrix}3.14&1\\\\4.21&2\\end{bmatrix}',
    '\\begin{bmatrix}1.1\\\\2.2\\end{bmatrix}\\begin{bmatrix}3.3\\\\4.4\\end{bmatrix}',
    '\\begin{bmatrix}1.1\\\\2.2+3\\end{bmatrix}',
    '\\begin{array}{r}7.3\\\\8.2\\end{array}', '\\text{1.2}\\begin{matrix}7.2\\\\8.4\\end{matrix}',
  ]) assert.equal(ink.matrixShape(expression(tex))?.separate ?? null, null, tex);
});

test('move one adjacent letter inside a fraction without changing its neighbouring group', () => {
  const raw = String.raw`\frac{rs}{rs}`;
  const first = ink.change(identify(raw), 1, 'j', 'sub');
  assert.equal(first, expression(String.raw`\frac{r_{j}}{rs}`));
  const next = ink.change(ink.editable(first), 3, 's', 'super');
  assert.equal(next, expression(String.raw`\frac{r_{j}}{r^{s}}`));
  assert.equal(ink.change(ink.editable(next), 3, 's', 'base'), first);
  assert.equal(ink.change(identify(raw), 2, 'k', 'sub'), null);
  assert.equal(ink.change(identify(String.raw`a_{pq}`), 2, 'q', 'super'), null);
  assert.equal(ink.change(identify(String.raw`\frac{rs^2}{t}`), 1, 's', 'sub'), null);
});

test('replacing, removing or adding a letter accent preserves scripts and command boundaries', () => {
  const old = identify(String.raw`\bar{u}_n+\nu`);
  assert.equal(ink.change(old, 0, 'U', 'base', 'tilde'), expression(String.raw`\tilde{U}_n+\nu`));
  assert.equal(ink.change(old, 0, 'U', 'base', ''), expression(String.raw`U_n+\nu`));
  assert.equal(ink.change(old, 3, 'ν', 'base', 'hat'), expression(String.raw`\bar{u}_n+\hat{\nu}`));
  assert.equal(ink.change(identify('q_i'), 1, 'z', 'sub', 'dot'), expression(String.raw`q_{\dot{z}}`));
  assert.equal(ink.change(identify(String.raw`\mu\vec{\nu}u`), 1, 'ν', 'base', ''), expression(String.raw`\mu\nu u`));
  assert.equal(ink.change(identify(String.raw`\mu\bar{t}a`), 1, 'P', 'base', ''), expression(String.raw`\mu Pa`));
  assert.deepEqual(ink.differences(old, identify(String.raw`\hat{u}_n+\nu`)), [0]);
});

test('only one-letter marks can be changed and no menu value may inject markup', () => {
  for (const name of ['hat', 'widehat', 'bar', 'overline', 'tilde', 'widetilde', 'dot', 'ddot', 'vec']) {
    const marked = ink.markedLetter('λ', name);
    assert.doesNotThrow(() => katex.renderToString(marked, { strict: 'error' }));
    const parsed = identify(marked);
    assert.equal(parsed.tokens[0].accent.name, name);
    assert.equal(ink.change(parsed, 0, 'v', 'base', ''), expression('v'));
  }
  for (const invalid of ['color', 'href', 'sqrt', '{}', 'a'.repeat(600), 2, {}, ['hat']]) {
    assert.equal(ink.markedLetter('p', invalid), null);
    assert.equal(ink.change(identify('a'), 0, 'a', 'base', invalid), null);
  }
  for (const value of ['∫', '+', '23', 'xy', '{}', ['q'], 0]) {
    assert.equal(ink.markedLetter(value, 'dot'), null);
  }
  const compound = identify(String.raw`\overline{ab}`);
  assert.equal(ink.change(compound, 0, 'x'), expression(String.raw`\overline{xb}`));
  assert.equal(ink.change(compound, 1, 'x', 'base', 'dot'), null);
});

test('staged replacements keep their positions even when two letters trade places', () => {
  const a = identify('abac');
  const b = identify('baac');
  assert.deepEqual(ink.changedPositions(b, a), [0, 1]);
  assert.deepEqual(ink.changedPositions(a, a), []);
  const c = identify(String.raw`\hat{a}b_{a}c`);
  assert.deepEqual(ink.changedPositions(a, c), [0, 2]);
  assert.deepEqual(ink.differences(identify('xabc'), identify('abc')), [0]);
});

test('a letter inside a group can take a Greek suffix without shifting an existing exponent', () => {
  const u = identify(String.raw`\frac{p\mu}{n\theta^k}`);
  assert.equal(ink.change(u, 1, 'μ', 'sub'), expression(String.raw`\frac{p_{\mu}}{n\theta^k}`));
  assert.equal(ink.change(u, 3, 'θ', 'sub'), null);
  assert.equal(ink.change(u, 2, 'ω', ['base']), null);
  assert.equal(ink.change(identify('qr'), 1, 'q', ['sub']), null);
  assert.equal(ink.change(identify('qr'), 1, 'q', 'sub', ['dot']), null);
  const composed = identify(String.raw`\tilde{\bar{x}}+\hat{xy}+\hat{a_i}`);
  for (const item of composed.tokens) assert.equal(item.accent, null);
});
