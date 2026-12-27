import assert from 'node:assert/strict';
import test from 'node:test';
import note from '../src/shared/ink-note.cjs';

test('differences refer to the source in each note, including punctuation and an inserted word', () => {
  const first = '前文 🖉. Use \\(a + b\\), then stop.';
  const second = '前文 🖉. Use \\(a - b\\), then stop.';
  const change = note.compare(first, second);
  const slice = (text, spans) => spans.map(({ start, end }) => text.slice(start, end));
  assert.equal(change.same, false);
  assert.deepEqual(change.contrast, ['+', '-']);
  assert.deepEqual(slice(first, change.first), ['\\(a + b\\)']);
  assert.deepEqual(slice(second, change.second), ['\\(a - b\\)']);
  const longer = first.replace('then stop', 'then always stop');
  const added = note.compare(first, longer);
  assert.deepEqual(added.first, []);
  assert.deepEqual(slice(longer, added.second), ['always']);
  assert.equal(note.compare(first, first.replace('a + b', 'a+b')).same, true);
  assert.equal(note.compare('\\(\\sin x\\)', '\\(\\sinx\\)').same, false);
  assert.equal(note.compare('\\(\\text{a b}\\)', '\\(\\text{ab}\\)').same, false);
  assert.equal(note.compare('不可删去', '不可删去!').same, false);
  const many = 'very '.repeat(271);
  assert.equal(note.compare(many, many + 'late').same, false);
});

test('only the selected occurrence changes and surrounding prose, numbers and delimiters survive', () => {
  for (const [l, r] of [['\\(', '\\)'], ['\\[', '\\]'], ['$', '$'], ['$$', '$$']]) {
    const original = l + 'x_1' + r;
    const source = '✍️ ' + original + '\n' + original + '. (11)\nEnd.';
    const start = source.lastIndexOf(original);
    const result = note.patch(source, start, '$$\n x_{i} \n$$');
    assert.deepEqual(result, {
      next: '✍️ ' + original + '\n' + l + 'x_{i}' + r + '. (11)\nEnd.',
      before: original, after: l + 'x_{i}' + r, same: false,
    });
    assert.equal(note.patch(source, start, '\\[x_1\\]').same, true);
  }
});

test('no patch for ambiguous positions, prose, new delimiters, labels or oversized substitutions', () => {
  for (const candidate of ['$$z$$ $$x$$', 'text \\[x\\]', 'z+1', '\\(z\\)', '$$z\\tag{4}$$',
    '$$a\\)text\\(b$$', '$$' + 'a'.repeat(512) + '$$']) {
    assert.equal(note.patch('\\(z\\) end', 0, candidate), null);
  }
  assert.equal(note.patch('Read $x$.', 6, '$$y$$'), null);
  assert.equal(note.patch('a'.repeat(9994) + '\\[q\\]', 9994, '$$q^{2}$$'), null);
});

test('one changed run of prime marks can be shown beside the two note choices', () => {
  const pair = (a, b) => note.compare('See \\(' + a + '\\)', 'See \\(' + b + '\\)').contrast;
  for (const [a, b, first, second] of [
    ["r' + q = 0", "r''+q=0", "r'", "r''"],
    ["w = H'''(s)", 'w=H(s)', "H'''", 'H'],
    ["(p + t)q", "(p + t')q", 't', "t'"],
  ]) {
    assert.deepEqual(pair(a, b), [first, second]);
    assert.deepEqual(pair(b, a), [second, first]);
  }
  for (const [a, b] of [
    ["q_i'", "q_i''"], ['a^i', "a^i'"], ["\\hat p'", "\\hat p''"],
    ['x', "x''''"], ['s', 's+'], ["q'+x", "q''+y"], ["q' + c'", "q + c'''"],
    ["\\text{a'}", "\\text{a''}"], ["x'_{k}", "x''_{k}"], ['x(t)', "x(t)'"],
  ]) assert.equal(pair(a, b), null);
});

test('a supported letter can retain its original case while accepting other changes explicitly', () => {
  const line = String.raw`Before \(F_{a}+F_{a}\) after`;
  const candidate = '$$\n F_{A}+F_{-A}\n$$';
  const start = line.indexOf('\\(');
  const choice = note.caseChoice(line, start, candidate);
  assert.deepEqual([choice.keep, choice.read, choice.count], ['a', 'A', 2]);
  assert.equal(choice.patch.next, 'Before \\(F_{a}+F_{-a}\\) after');
  assert.equal(note.patch(line, start, candidate).next, 'Before \\(F_{A}+F_{-A}\\) after');

  const first = '$S_i+2i$';
  const single = note.caseChoice(first, 0, '\\[S_I+3i\\]');
  assert.equal(single.count, 1);
  assert.equal(single.patch.next, '$S_i+3i$');
  assert.equal(note.caseChoice('$Q^2$', 0, '$$q^3$$').patch.next, '$Q^3$');
});

test('case comparison skips ambiguous letters, unsupported markup and changes already covered by keeping the original', () => {
  for (const [a, b] of [
    ['K+k', 'K-K'], ['S_j', 'S+J'], ['m', 'M+M'], ['i+j', 'I-J'],
    ['i+y', 'I+y'], ['x+1', 'x+2'], ['X', '\\text{x}'], ['f_a', 'f_\\alpha'],
    ['F', '\\frac{x}{y}'], ['\\Pi', '\\pi'], ['i', '\\unknown{i}'],
  ]) assert.equal(note.caseChoice('$' + a + '$', 0, '$$' + b + '$$'), null, a);
  for (const bad of [null, false, 1, ' ', 'x', '$p$', '$$p$$extra']) {
    assert.equal(note.caseChoice('$P$', 0, bad), null);
    assert.equal(note.caseChoice(bad, 0, '$$q+1$$'), null);
  }
  assert.equal(note.caseChoice('a $P$', 3, '$$p+1$$'), null);
});
