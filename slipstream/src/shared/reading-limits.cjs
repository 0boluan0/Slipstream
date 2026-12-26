'use strict';

// Read a literal comparison in the selected excerpt. Never derive a boundary
// from a translated inequality, a provider answer, or the surrounding domain.
(function expose(root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make(require('./reading-math.cjs'));
  else root.readingLimits = make(root.readingMath);
})(globalThis, ({ mathRanges }) => {
  const words = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
  const han = '零 一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ');
  const signs = {
    'greater than or equal to': '≥', 'less than or equal to': '≤',
    'at least': '≥', 'at most': '≤', 'no more than': '≤', 'no fewer than': '≥', 'no less than': '≥',
    'greater than': '>', 'more than': '>', 'above': '>', 'less than': '<', 'fewer than': '<', 'below': '<',
  };
  const operator = Object.keys(signs).join('|').replaceAll(' ', '[ \\t]+');
  const number = String.raw`(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,12})(?:\.\d{1,10})?`;
  const pattern = new RegExp(String.raw`(?:\b(${operator})[ \t]+|(?<![<>=!+\-~])([<>]=?|[≥≤])[ \t]*)(${number}|${words.join('|')})([ \t]*%|[ \t]+per[ \t]*cent\b)?`, 'giu');
  const sourceNumbers = new RegExp(String.raw`\b(?:${number}|${words.join('|')})\b`, 'giu');
  const key = s => {
    const index = words.indexOf(s.toLowerCase());
    return index < 0 ? s.replaceAll(',', '') : String(index);
  };
  // A number at the start of a ratio, unit multiplier, range, or version
  // is not a complete endpoint. Skip ambiguous cases instead of truncating.
  const continuation = /^[ \t]*(?:[+\-−×*/÷=^~–—°%:<>≥≤…]|\.\d|,\d|\.{2}|\d)/u;
  const multiplier = /^(?:to|times|x|out of|and a half|dozen|hundred|thousand|million|billion|trillion|basis points?|halves|quarters?|thirds?|tenths?)\b/iu;
  const ratio = /^in (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/iu;
  function uncertain(before, after, symbol) {
    const next = after.trimStart();
    if (/^[\p{L}\p{N}_]/u.test(after) || continuation.test(next) || multiplier.test(next) || ratio.test(next)) return true;
    if (symbol && /(?:[A-Za-z]{2,}|\d|\$)$/u.test(before)) return true;
    const clause = before.split(/[.!?;:\n]/u).pop();
    return /\b(?:not|no|never|cannot|neither|nor|roughly|approximately|about|almost|barely)\b|n['’]t\b/iu.test(clause);
  }

  // Only connect a translated selection when it identifies one quantity.
  // A bare 一 in ordinary Chinese often has nothing to do with a number.
  function selectedValue(quote) {
    const values = (quote.match(/\d+(?:,\d{3})*(?:\.\d+)?[ \t]*[%％]?/gu) || [])
      .map(v => key(v).replace(/[ \t]+/gu, '').replace('％', '%'));
    const written = /(?:至少|最少|至多|最多|超过|不少于|不低于|多于|少于|大于|小于|高于|低于)(?:(?![零一两二三四五六七八九十百千万亿点])\p{Script=Han}){0,4}([零一两二三四五六七八九十百千万亿点]+)/gu;
    for (const m of quote.matchAll(written)) {
      const n = han.indexOf(m[1].replace('两', '二'));
      if (n < 0) return '';
      values.push(String(n));
    }
    return values.length === 1 ? values[0] : '';
  }

  function comparisonAt(source, quote, range) {
    if (!source || !quote || source.length > 12000 || (range && source.slice(range.start, range.end) !== quote)) return null;
    const selected = !range && selectedValue(quote);
    if (!range && !selected) return null;
    const blocked = mathRanges(source);
    for (const m of source.matchAll(/```[^]*?(?:```|$)|`[^`\n]*(?:`|$)|\b(?:https?:\/\/|www\.)\S+/giu))
      blocked.push({ start: m.index, end: m.index + m[0].length });
    let result = null;
    for (const m of source.matchAll(pattern)) {
      const [phrase, word, symbol, literal, suffix] = m;
      const start = m.index, end = start + phrase.length;
      if (blocked.some(r => start < r.end && end > r.start)) continue;

      const digits = key(literal), percent = suffix ? '%' : '';
      if (range) {
        const coversOperator = range.start <= start && range.end >= start + (word || symbol).length;
        const coversValue = range.start <= end - literal.length - (suffix || '').length && range.end >= end;
        if (!coversOperator && !coversValue) continue;
      } else {
        if (selected !== digits + percent) continue;
        const matches = [...source.matchAll(sourceNumbers)].filter(v => key(v[0]) === digits);
        if (matches.length !== 1) continue;
      }
      if (uncertain(source.slice(0, start), source.slice(end), symbol)) continue;
      if (result) return null;
      const sign = word ? signs[word.toLowerCase().replace(/[ \t]+/gu, ' ')]
        : ({ '>=': '≥', '<=': '≤' }[symbol] || symbol);
      result = { phrase, sign, value: (words.includes(literal.toLowerCase()) ? digits : literal) + percent };
    }
    return result;
  }

  function describeComparison({ phrase, sign, value }, selectedEnglish, image = false) {
    const includes = sign === '≥' || sign === '≤' ? '含' : '不含';
    const expression = sign + ' ' + value;
    const origin = image ? '图中文字' : '原文';
    const note = `${origin}「${phrase}」对应 ${expression}，${includes} ${value}`;
    const detail = !image && selectedEnglish?.trim() === phrase
      ? `${expression} · ${includes} ${value}` : note;
    return { expression, includes, value, note, detail };
  }

  return { comparisonAt, describeComparison };
});
