import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import ink from '../src/shared/ink-symbols.cjs';

const tex = String.raw;

test('a repeated subscript in a note is addressed by source position across inline and display runs', () => {
  const source = tex`🔎 $f_q$  \(\rho \neq \text{integer}\), take \(b_q(t)+b_{q}(t)\)
\[ z = b_q \]`;
  const note = ink.note(source);
  assert.equal(note.parts.length, 4);
  assert.deepEqual(note.parts.map(p => p.display), [false, false, false, true]);
  assert.deepEqual(note.tokens.map(t => t.label), ['f', 'q', 'ρ', '≠', 'b', 'q', 't', '+', 'b', 'q', 't', 'z', '=', 'b', 'q']);
  for (const token of note.tokens) assert.equal(source.slice(token.start, token.end), token.raw);
  for (const part of note.parts) {
    assert.doesNotThrow(() => katex.renderToString(part.tagged, { trust: false, displayMode: part.display }));
  }
  const next = ink.change(note, 9, '−q');
  assert.equal(next, source.replace('b_{q}', 'b_{-q}'));
  const parsed = ink.note(next);
  assert.deepEqual(ink.changedPositions(note, parsed), [9]);
  assert.equal(ink.change(parsed, 9, 'q'), source);
  assert.equal(ink.change(parsed, 2, 'p'), next.replace('\\rho', 'p'));
});

test('a signed index stays grouped and can be edited again without consuming adjacent letters', () => {
  for (const [initial, signed, expected] of [
    ['z_rN', '-r', 'z_{-r}N'], ['t^3e', '−3', 't^{-3}e'],
    ['P_{\\theta}', '-θ', 'P_{-\\theta}'], ['a^{10}', '-10', 'a^{-10}'],
    ['u_{i}^2', '−i', 'u_{-i}^2'], ['C^\\alpha', '−β', 'C^{-\\beta}'],
  ]) {
    const parsed = ink.correction('\\[' + initial + '\\]');
    const changed = ink.change(parsed, 1, signed);
    assert.equal(changed, '\\[' + expected + '\\]');
    const edited = ink.correction(changed);
    assert.equal(edited.tokens[1].label, signed.replace('-', '−'));
    assert.equal(edited.tokens.length, parsed.tokens.length);
    assert.doesNotThrow(() => katex.renderToString(edited.tagged, { trust: false }));
    assert.equal(ink.change(edited, 1, signed.slice(1)), changed.replace('-', ''));
  }
});

test('a sign shortcut never widens its scope to a base letter, arbitrary TeX or a compound index', () => {
  for (const [source, i, value] of [
    ['t_q', 0, '-t'], ['r_{k+1}', 1, '−k'], ['e^{-st}', 2, '-s'],
    ['x^{n}', 1, '--n'], ['A_k', 1, '-k+1'], ['A_k', 1, '-\\input'],
    ['a_{\\hat{q}}', 1, '-q'], ['x_k', 1, '−+'], ['x_k', 1, '−→'],
  ]) {
    const plan = ink.correction('\\[' + source + '\\]');
    assert(plan, source);
    assert.equal(ink.change(plan, i, value), null);
  }
});

test('unsupported math, prose, money and literal text cannot become editable symbols', () => {
  const literal = 'Use `$w_n$` or pay $10 per unit. ';
  assert.equal(ink.note(literal), null);
  assert.equal(ink.note('only \\(\\text{index}\\)'), null);
  const notes = 'Before \\(x+\\htmlClass{test}{x}\\) and \\(u\\tag{n}\\), then $$\\frac{z}{t}$$.';
  const parsed = ink.note(notes);
  assert.equal(parsed.parts.length, 1);
  assert.deepEqual(parsed.tokens.map(t => t.label), ['z', 't']);
  assert.equal(ink.change(parsed, 0, 'ζ'), notes.replace('{z}', '{\\zeta}'));
  assert.equal(ink.note('d'.repeat(10001) + '$a$'), null);
  assert.equal(ink.note('\\(s\\) '.repeat(150)), null);
  assert.equal(ink.note(null), null);
});
