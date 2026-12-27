'use strict';

const { identify } = require('../shared/ink-symbols.cjs');
const { canRenderMath } = require('./formula-document');
const { mathRanges } = require('../shared/reading-math.cjs');

// Only a whole quotient has a single unambiguous pair of operands. Keep
// both TeX slices as written, including the d in a differential.
function quotient(text) {
  if (!identify(text)) return;
  const tex = mathRanges(text)[0].tex.trim();
  if (/[\r\n&=<>]|\\\\|\\(?:begin|end|binom)\b/u.test(tex)) return;
  if (tex.includes('/')) {
    // Restrict slash notation to atomic operands, with an optional
    // coefficient on the left. Do not guess the scope of a trailing factor.
    const ratio = /^((?:\d+(?:\^\{-?\d+\})?\s*)?[a-zA-Z])\s*\/\s*([a-zA-Z]|\\sqrt\s*\{[a-zA-Z]{1,5}\})$/u.exec(tex);
    if (ratio) return ratio.slice(1);
    return;
  }
  const prefix = /^\\[td]?frac\s*/u.exec(tex);
  if (!prefix || tex.match(/\\[td]?frac\b/gu)?.length !== 1) return;
  const values = [];
  let start = prefix[0].length;
  while (values.length < 2) {
    if (tex[start] !== '{') return;
    let end = start, depth = 1;
    while (++end < tex.length) {
      if (tex[end] === '{') depth++;
      if (tex[end] === '}') {
        depth--;
        if (!depth) break;
      }
    }
    const value = tex.slice(start + 1, end).trim();
    if (depth || !value || value.length > 64 || /\\[{}]/u.test(value)) return;
    values.push(value);
    start = end + 1;
    while (start < tex.length && /\s/u.test(tex[start])) start++;
  }
  if (start === tex.length && values.every(value => identify('$$' + value + '$$'))) return values;
}

function differential(value) {
  const match = /^(d|\\mathrm\{d\}|\\partial)\s*(?:\\[,;! ]\s*)?((?:[a-zA-Z]|\\[a-zA-Z]+)(?:_(?:[a-zA-Z0-9]|\{[a-zA-Z0-9]\}))?)$/u.exec(value);
  if (!match) return;
  const variable = match[2];
  const parsed = identify('$$' + variable + '$$');
  if (parsed?.tokens[0]?.level !== 'base' || !/^\p{L}$/u.test(parsed.tokens[0].label)) return;
  return { variable, partial: match[1] === '\\partial' };
}

// A small, positive grammar. A request for an interpretation, a proof,
// other quantities or an additional task must still reach normal Q&A.
function requestParts(question, derivative) {
  if (typeof question !== 'string' || question.length > 96) return;
  const direct = /^(?:what(?:'s| is) (?:the )?)?(numerator|denominator)\s*\??$/iu.exec(question);
  if (direct) return direct[1].toLowerCase() === 'numerator' ? { top: true } : { bottom: true };
  const normalized = question.replace(/\s/gu, '').replace(/[，,]还是/gu, '还是')
    .replace(/(?:请)?(?:按|根据|依据)(?:原式|公式|算式)(?:来)?回答/gu, '');
  const clauses = normalized.split(/[，,。；;？?！!]/u).filter(Boolean);
  if (!clauses.length) return;
  const request = {};
  for (let clause of clauses) {
    clause = clause.replace(/^(?:请问|请|再|那么|那|并|也|顺便)/u, '').replace(/(?:呢|啊|呀|吗|吧)$/u, '');
    clause = clause.replace(/^(?:这个|这条|该|原)?(?:公式|式子|分式)(?:里|中)?的?/u, '');
    const parts = /^(?:写出|指出|读出|告诉我|哪个是)?(?:分子|分母)(?:[和与、]?(?:分子|分母))?(?:分别)?(?:是(?:什么|哪个|哪一项|多少))?$/u.exec(clause);
    if (parts) {
      if (clause.includes('分子')) request.top = true;
      if (clause.includes('分母')) request.bottom = true;
      continue;
    }
    const choice = /^(分子|分母)是(.+?)还是(.+)$/u.exec(clause);
    if (choice && choice.slice(2).every(option => /^[-+a-zA-Zα-ωΑ-Ω0-9.]{1,10}(?:的(?:平方根|平方|倒数))?$/u.test(option))) {
      request[choice[1] === '分子' ? 'top' : 'bottom'] = true;
      continue;
    }
    if (!derivative) return;
    if (derivative.bottom.partial && clause.includes('自变量')) return;
    if (clause.startsWith(derivative.top.variable)) clause = clause.slice(derivative.top.variable.length);
    if (/^(?:谁|什么)?(?:是)?对(?:什么|谁|哪个变量)(?:来)?求(?:偏)?导(?:数)?$/u.test(clause)
      || /^(?:解释|写出|指出)?(?:分母(?:里|中)?的?)?(?:微分变量|求导变量|自变量)(?:是(?:什么|谁|哪个|哪一个))?$/u.test(clause)) {
      request.variable = true;
      continue;
    }
    return;
  }
  return request;
}

function formulaAnswer(view, task) {
  if (!task?.question || task.focus || task.captionOnly || view.phase !== 'done' || view.formulaStatus === 'uncertain'
    || view.handwritingDraft || view.notice || view.formulaNotice || view.formulaAreas?.annotation || view.segments?.length !== 1) return;
  const segment = view.segments[0];
  const { text } = task;
  if (segment.code || segment.status !== 'done' || segment.source !== text || segment.translation !== text || view.sourceText !== text) return;
  const values = quotient(text);
  if (!values) return;
  const [numerator, denominator] = values;
  const top = differential(numerator), bottom = differential(denominator);
  const derivative = top && bottom && top.partial === bottom.partial ? { top, bottom } : null;
  const wanted = requestParts(task.question, derivative);
  if (!wanted || !canRenderMath(mathRanges(text)[0].tex, true) || !values.every(raw => canRenderMath(raw, false))) return;
  const answer = [];
  if (wanted.top) answer.push(`分子是 $${numerator}$。`);
  if (wanted.bottom || wanted.variable) {
    const detail = wanted.variable ? `，求导变量是 $${bottom.variable}$` : '';
    answer.push(`分母是 $${denominator}$${detail}。`);
  }
  if (wanted.variable) {
    const operation = bottom.partial ? '求偏导' : '求导';
    answer.unshift(`按常见记法，$${top.variable}$ 对 $${bottom.variable}$ ${operation}。`);
  }
  return answer.join('') || undefined;
}

module.exports = { formulaAnswer };
