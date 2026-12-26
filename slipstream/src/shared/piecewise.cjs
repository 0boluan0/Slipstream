'use strict';

// Read one explicit definition. Unsupported conditions disable the check.
// Report gaps and overlaps literally, without choosing a default.
(function expose(root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('./reading-math.cjs'));
  else root.readingPiecewise = make(root.readingMath);
})(globalThis, ({ mathRanges }) => {
  const decimal = /^[+-]?\d{1,8}(?:\.\d{1,6})?$/u;
  const number = text => typeof text === 'string' ? text.trim().replace(/^−/u, '-') : '';

  function match(row, input) {
    const a = Number(input), b = Number(row.bound);
    switch (row.operator) {
      case '≤': return a <= b;
      case '<': return a < b;
      case '≥': return a >= b;
      case '>': return a > b;
      case '=': return a === b;
      default: return false;
    }
  }

  function unwrap(value) {
    const text = value.trim().replace(/[,.;]\s*$/u, '').trim();
    if (!text.startsWith('{') || !text.endsWith('}')) return text;
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') depth++;
      if (text[i] === '}' && !--depth && i < text.length - 1) return text;
    }
    return depth === 0 ? text.slice(1, -1).trim().replace(/[,.;]\s*$/u, '').trim() : text;
  }

  function parseRow(value, imageReading) {
    const cells = value.split('&');
    if (cells.length !== 2) return null;
    const expression = unwrap(cells[0]);
    if (!expression || expression.length > 100 || /[^\p{L}\d.\s+−*/^_(){}\\-]/u.test(expression)
        || /\\/u.test(expression.replace(/\\(?:alpha|beta|gamma|delta|lambda|theta|pi|mu|sigma|exp|log|ln|sin|cos|tan|sqrt|frac|cdot|times)(?![A-Za-z])/gu, ''))) return null;
    const brackets = [];
    for (const c of expression) {
      if (c === '(' || c === '{') brackets.push(c);
      if (c === ')' && brackets.pop() !== '(' || c === '}' && brackets.pop() !== '{') return null;
    }
    if (brackets.length) return null;

    const condition = unwrap(cells[1])
      .replace(/^\\(?:text|mathrm)\s*\{([a-zA-Z~\s]+)\}/u, (_, word) => word.replace(/[\s~]/gu, '') + ' ')
      .replace(/^(if\s*)?(?:\\[,:; ]|~)\s*/iu, '$1 ').trim();
    if (/^otherwise$/iu.test(condition)) return { expression, condition: 'otherwise' };
    const parts = /^(?:if\s+)?([a-zA-Z])\s*(\\[lg]eq?(?![a-zA-Z])|[=<>≤≥])\s*([+−-]?\s*\d[\d. ]*)$/iu.exec(condition);
    if (!parts) return null;
    const [, variable, sign, digits] = parts;
    // A formula decoder can put a single ASCII space between every
    // digit. In ordinary TeX math those spaces are invisible. Explicit
    // spacing, prose, irregular groups or broken lines never qualify.
    const printed = number(digits.replace(/^([+−-])\s+/u, '$1'));
    if (printed.includes(' ') && (!imageReading || !/^[+-]?(?:\d+|\d(?: \d)+)(?: ?\. ?(?:\d+|\d(?: \d)+))?$/u.test(printed))) return null;
    const bound = printed.replace(/ /gu, '');
    if (!decimal.test(bound)) return null;
    const operator = ['\\le', '\\leq'].includes(sign) ? '≤' : ['\\ge', '\\geq'].includes(sign) ? '≥' : sign;
    if (operator.length !== 1) return null;
    return { expression, variable, operator, bound, condition: `${variable} ${operator} ${bound}` };
  }

  function readCases(text, { imageReading = false } = {}) {
    if (typeof text !== 'string' || !text.includes('\\begin{cases}')) return null;
    const displays = mathRanges(text).filter(m => m.display);
    if (displays.length !== 1 || displays[0].tex.length > 700) return null;
    const definition = /^\s*(?:[a-zA-Z]+|\\(?:text|mathrm|operatorname)\s*\{[A-Za-z ]+\})\s*\(\s*([a-zA-Z])\s*\)\s*=\s*\\begin\{cases\}([\s\S]+)\\end\{cases\}\s*[,.;]?\s*$/u.exec(displays[0].tex);
    if (!definition) return null;
    const [, variable, body] = definition;
    const lines = body.trim().split('\\\\');
    if (!lines.at(-1).trim()) lines.pop();
    if (lines.length < 2 || lines.length > 5) return null;
    const rows = [];
    for (const line of lines) {
      const row = parseRow(line, imageReading);
      if (!row) return null;
      if (row.condition === 'otherwise') {
        if (rows.length !== lines.length - 1) return null;
      } else if (row.variable !== variable) return null;
      rows.push({ ...row, variable });
    }
    return { variable, rows };
  }

  // Keep the arithmetic deliberately small. For any other expression the
  // reader still sees which row applies, including its exact symbolic value.
  function rational(value) {
    const [whole, part = ''] = value.split('.');
    return [BigInt(whole + part), 10n ** BigInt(part.length)];
  }

  function exactValue({ expression, variable }, input) {
    const terms = /^([+-]?)([a-zA-Z]|\d+(?:\.\d+)?)(?:\/(\d+))?(?:([+-])(\d+(?:\.\d+)?)(?:\/(\d+))?)?$/u;
    if (/[\d.]\s+[\d.]/u.test(expression)) return null;
    const parts = terms.exec(expression.replace(/−/gu, '-').replace(/\s+/gu, ''));
    if (!parts) return null;
    const [, sign, operand, scale = '1', op, offset = '0', divisor = '1'] = parts;
    const first = operand === variable ? input : operand;
    if (![first, scale, offset, divisor].every(n => decimal.test(n)) || !Number(scale) || !Number(divisor)) return null;
    const [a, b] = rational(first), [c, d] = rational(offset);
    const left = b * BigInt(scale), right = d * BigInt(divisor);
    const top = (sign === '-' ? -a : a) * right + (op === '-' ? -c : c) * left;
    const bottom = left * right;
    let m = top < 0n ? -top : top, n = bottom;
    while (n) [m, n] = [n, m % n];
    return m === bottom ? String(top / m) : `${top / m}/${bottom / m}`;
  }

  function atInput(rule, text) {
    const input = number(typeof text === 'string' ? text.replace(/[０-９＋－．]/gu,
      c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)) : '').replace(/^([+-]?)\./u, (_, sign) => sign + '0.');
    if (!rule || !decimal.test(input)) return null;
    const hits = [];
    rule.rows.forEach((row, i) => {
      if (match(row, input) || (!hits.length && row.condition === 'otherwise')) hits.push(i + 1);
    });
    if (hits.length > 1) return { input, row: null, value: null, conflict: hits };
    const row = hits[0] || 0;
    return { input, row, value: row ? exactValue(rule.rows[row - 1], input) : null };
  }

  function checkpoints(rule) {
    const values = rule.rows.filter(row => row.bound).map(row => row.bound).concat('0');
    const unique = values.filter((v, i) => values.findIndex(n => Number(n) === Number(v)) === i);
    return unique.map(value => atInput(rule, value));
  }

  function questionPoints(rule, question) {
    // Use plain numerals as examples only. Never split arithmetic, scaled
    // quantities, or ranges into individual inputs. Keep the full question.
    const edges = checkpoints(rule);
    const unsafe = /[*/^_%％÷×~±]|[.]\d+\.|\d\s*(?:[eE万千百亿]|分之)|\d\s*[-+−–至到,:：]\s*\d|\d\s+\d/u;
    if (!question || unsafe.test(question)) return edges;
    const picks = [];
    const add = input => {
      const point = atInput(rule, input);
      if (point && !picks.some(p => Number(p.input) === Number(point.input))) picks.push(point);
    };
    for (const found of question.matchAll(/(?:[+−正负-]\s*)?\d+(?:\.\d+)?/gu)) {
      const before = question.slice(0, found.index).trimEnd();
      const after = question.slice(found.index + found[0].length).trimStart();
      if (/[.a-zA-Z列图第表式页章行]$|第[（(]$/u.test(before) || /^[a-zA-Z]/u.test(after)) continue;
      const input = found[0].replace(/\s+/gu, '').replace('负', '-').replace('正', '').replace('−', '-');
      if (before.endsWith('=')) {
        const left = before.slice(0, -1).trimEnd();
        if (!left.endsWith(rule.variable) || /[a-zA-Z]$/u.test(left.slice(0, -1))) continue;
      } else if (question.includes('=') && !edges.some(p => Number(p.input) === Number(input))) continue;
      add(input);
    }
    if (picks.length && /零(?!点|下)/u.test(question)) add('0');
    return picks.length && picks.length <= 3 ? picks : edges;
  }

  return { readCases, atInput, checkpoints, questionPoints };
});
