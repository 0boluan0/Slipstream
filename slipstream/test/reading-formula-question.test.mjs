import assert from 'node:assert/strict';
import test from 'node:test';
import { formulaAnswer } from '../src/main/reading-formula-question.js';

const ask = (text, question, view = {}, task = {}) => formulaAnswer({
  phase: 'done', sourceText: text, segments: [{ source: text, translation: text, status: 'done' }], ...view,
}, { text, question, ...task });

test('reports complete operands and separates the differential from the variable', () => {
  const q = String.raw`\[\dfrac{\mathrm{d}u_{a}}{\mathrm{d}\,\phi}\]`;
  assert.equal(ask(q, '分子和分母分别是什么？'), String.raw`分子是 $\mathrm{d}u_{a}$。分母是 $\mathrm{d}\,\phi$。`);
  const answer = ask(q, '对谁求导？指出分母。');
  assert(answer.includes(String.raw`$u_{a}$ 对 $\phi$ 求导`));
  assert(answer.includes(String.raw`分母是 $\mathrm{d}\,\phi$`));
  assert.match(answer, /求导变量是 \$\\phi\$/u);
  const p = String.raw`$$\frac{\partial v}{\partial b_2}$$`;
  assert.match(ask(p, '谁对谁求偏导？'), /v\$ 对 \$b_2\$ 求偏导/u);
  assert.equal(ask(p, 'What is the numerator?'), String.raw`分子是 $\partial v$。`);
  assert.equal(ask(String.raw`$$w/\sqrt{A}$$`, '分母是A还是A的平方根？'), String.raw`分母是 $\sqrt{A}$。`);
});

test('structure does not claim a meaning or treat other symbols as a derivative', () => {
  const d = String.raw`$$\tfrac{da}{dx}$$`;
  for (const q of ['为什么分母这样写？', '分母是零怎么办？', '谁对谁求导？说明物理意义。', '分母是什么？再帮我算出数值。',
    'x 是对什么求导？', '自变量的取值范围是什么？', '对 x 求导。', '分子表示什么？', '如果分母没有负号呢？']) {
    assert.equal(ask(d, q), undefined, q);
  }
  for (const formula of [String.raw`\frac{dx}{\partial y}`, String.raw`\frac{h}{g}`, String.raw`\frac{dt^2}{dy}`,
    String.raw`\frac{d u+v}{d x}`, String.raw`\frac{\delta s}{\delta t}`, String.raw`\frac{d}{dx}`]) {
    assert.equal(ask('$$' + formula + '$$', '对什么求导？'), undefined, formula);
  }
});

test('requires one complete, unchanged and trusted-for-display quotation', () => {
  const text = String.raw`$$\frac{a}{b+c}$$`, q = '分母是什么？';
  assert.equal(ask(text, q), '分母是 $b+c$。');
  for (const part of ['x/y+z', 'a/bc', 'a/b/c', String.raw`u+\frac{a}{b}`, String.raw`\frac{a}{b}-3`,
    String.raw`\frac{x}{\frac{y}{z}}`, String.raw`\frac{}{x}`, String.raw`\frac{a}{x\tag{A}}`,
    String.raw`\frac{u}{\unknown}`, String.raw`\frac{x}{b\}c}`]) {
    assert.equal(ask('$$' + part + '$$', q), undefined, part);
  }
  for (const view of [{ notice: '请核对' }, { phase: 'review' }, { handwritingDraft: true },
    { formulaStatus: 'uncertain' }, { sourceText: 'other' }, { segments: [] },
    { segments: [{ source: text, translation: text, status: 'done', code: true }] },
    { segments: [{ source: text, translation: 'new', status: 'done' }] }]) {
    assert.equal(ask(text, q, view), undefined);
  }
  for (const options of [{ focus: { original: true } }, { captionOnly: true }]) {
    assert.equal(ask(text, q, {}, options), undefined);
  }
  assert.equal(ask(text + ' follows.', q), undefined);
});

test('one printed fraction in a product or equality answers position questions only', () => {
  for (const prefix of ['v=', '3a', '\\int ', '\\oint ', '\\Delta V=\\int_{a}^{b}', '\\sum_{i=1}^{m}']) {
    const text = '$$' + prefix + String.raw`\frac{\gamma s}{z_{k}}` + '$$';
    assert.equal(ask(text, '分母是什么？'), '分母是 $z_{k}$。', prefix);
    assert.equal(ask(text, 'numerator?'), String.raw`分子是 $\gamma s$。`);
    assert.equal(ask(text, '分母是什么意思？'), undefined);
    assert.equal(ask(text, '结果是多少？'), undefined);
    assert.equal(ask(text, '为什么这里有分母？'), undefined);
  }
  const integral = String.raw`\[\int_{0}^{1}\tfrac{da}{1+a}\,da\]`;
  assert.equal(ask(integral, '分子和分母是什么？'), '分子是 $da$。分母是 $1+a$。');
  assert.equal(ask(String.raw`$$y=k\frac{du}{dr}$$`, '对哪个变量求导？'), undefined);
});

test('unresolved scope cannot establish an embedded quotient from a subexpression', () => {
  for (const body of [
    String.raw`u=\frac{x}{y}+\frac{z}{w}`, String.raw`k=\frac{p}{\frac{q}{r}}`,
    String.raw`\oint\frac{a}{b}/t`, String.raw`\sqrt{\frac{w}{x}}`, String.raw`P_{a\frac{w}{x}}`,
    String.raw`k\frac{w}{x}^{2}`, String.raw`\frac{a=b}{c}`, String.raw`x=\frac{a}{b}\binom{j}{k}`,
    String.raw`w+=\frac{a}{b}`, String.raw`\int_\frac{a}{b} u`, String.raw`\frac{a}{b}=\frac{c}{d}`,
    String.raw`x=\frac{a}{b}\quad z=1`, String.raw`\frac{p}{q}\lt j`,
  ]) assert.equal(ask('$$' + body + '$$', '分母是什么？'), undefined, body);
});

test('a question about the variable alone does not repeat the whole denominator', () => {
  const text = String.raw`$$\frac{dy}{d\theta}$$`;
  assert.equal(ask(text, '对什么求导？'), String.raw`按常见记法，$y$ 对 $\theta$ 求导。`);
  assert.equal(ask(text, '分母是什么？'), String.raw`分母是 $d\theta$。`);
});
