import assert from 'node:assert/strict';
import test from 'node:test';
import katex from 'katex';
import ink from '../src/shared/ink-symbols.cjs';
import { compactDisplay } from '../src/main/local-reader/ink-display.js';

test('a short display with spaced math scripts becomes editable without changing the typeset formula', () => {
  const input = String.raw`$$\int_ {m} ^ {p} \alpha v ^ {2} d x$$`;
  const output = compactDisplay(input);
  assert.equal(output, String.raw`$$\int_{m}^{p}\alpha v^{2}dx$$`);
  const render = text => katex.renderToString(text.slice(2, -2), { displayMode: true, trust: false, output: 'html' });
  assert.equal(render(input), render(output));
  const parsed = ink.editable(output);
  assert.deepEqual(parsed.tokens.map(t => t.label), ['∫', 'm', 'p', 'α', 'v', '2', 'd', 'x']);
  assert.equal(ink.change(parsed, 2, 'R'), String.raw`$$\int_{m}^{R}\alpha v^{2}dx$$`);
  assert.equal(compactDisplay(output), output);
});

test('text, unsupported markup, multiple displays, explicit spaces, comments and long drafts stay verbatim', () => {
  for (const s of [
    'z ^ {2}', '$p _ {2}$', 'See $$ p ^ {3} $$', '$$x + y$$\n$$u + v$$',
    String.raw`\[\text{side A} + x _ {3}\]`, String.raw`$$g\ y ^ {2}$$`,
    String.raw`$$\hspace{1em} a b$$`, String.raw`$$\alpha b + \notValid$$`,
    '$$x + % removed?\ny$$', '$$x + { y$$', '$$' + 'a ^ {2} '.repeat(74) + '$$',
    String.raw`$$\href{https://invalid.example/}{r _ {1}}$$`,
  ]) assert.equal(compactDisplay(s), s);
});

test('norm bars and centred array alignment markers never become editable operands', () => {
  const data = String.raw`\[y = \|z - x\| ^ {2}\]`;
  const norm = ink.editable(compactDisplay(data));
  assert.deepEqual(norm.tokens.map(t => t.label), ['y', '=', 'z', '−', 'x', '2']);
  assert.equal(ink.change(norm, 4, 'k'), String.raw`\[y=\|z-k\|^{2}\]`);
  const s = String.raw`$$B=\left[\begin{array}{c c}2 & 1 \\ 2 & 1\end{array}\right]$$`;
  const parsed = ink.editable(s);
  assert.deepEqual(parsed.tokens.map(t => t.label), ['B', '=', '2', '1', '2', '1']);
  assert.doesNotThrow(() => katex.renderToString(parsed.tagged, { trust: false, strict: 'error' }));
  assert.deepEqual(ink.matrixShape(s), { rows: 2, columns: 2, separate: null });
  assert.equal(ink.change(parsed, 4, '7'), s.replace('\\\\ 2', '\\\\ 7'));
  assert.equal(ink.matrixShape(s.replace('{c c}', '{c}')), null);
  for (const spec of ['{r c}', '{|cc|}', '{p{1cm}c}', '{cccccccccc}']) {
    assert.equal(ink.editable(s.replace('{c c}', spec)), null);
  }
  const one = String.raw`$$\begin{array}{c}0.2 \\ 0.4\end{array}$$`;
  assert.deepEqual(ink.matrixShape(one), { rows: 2, columns: 1, separate: null });
});
