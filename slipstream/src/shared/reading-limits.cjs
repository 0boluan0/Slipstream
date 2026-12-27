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
  const multiplier = /^(?:to|times|x|out of|dozen|hundred|thousand|million|billion|trillion|basis points?|percentage points?|parts? per)\b/iu;
  const denominator = /^(?:half|halves|(?:quarter|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|hundredth|thousandth)s?)\b/iu;
  const tens = 'thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
  const count = String.raw`(?:\d+|${words.join('|')}|${tens}|(?:a\s+)?(?:hundred|thousand|million|billion))\b`;
  const ratio = new RegExp(String.raw`^in\s+(?:every\s+)?${count}`, 'iu');
  const mixed = new RegExp(String.raw`^and\s+(?:a\b|${count})(?:\s*[/⁄]|[\s-]+(?=\w))`, 'iu');
  // Walk negations and clause breaks once, in the same order as the amounts.
  // Capture group 1 is a clause break. A decimal point is not a break.
  function negatedAt(text, markers) {
    const events = text.matchAll(markers);
    let next = events.next().value, active = false;
    return index => {
      while (next && next.index < index) {
        active = !next[1];
        next = events.next().value;
      }
      return active;
    };
  }

  function uncertain(before, after, symbol) {
    const next = after.trimStart();
    if (/^[\p{L}\p{N}_]/u.test(after) || continuation.test(next) || multiplier.test(next)
      || denominator.test(next) || ratio.test(next)) return true;
    const part = next.match(mixed)?.[0];
    if (part && (/[/⁄]$/u.test(part) || denominator.test(next.slice(part.length)))) return true;
    return symbol && /(?:[A-Za-z]{2}|\d|\$)$/u.test(before);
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

  function exclusions(source) {
    const blocked = mathRanges(source);
    for (const m of source.matchAll(/```[^]*?(?:```|$)|`[^`\n]*(?:`|$)|\b(?:https?:\/\/|www\.)\S+/giu))
      blocked.push({ start: m.index, end: m.index + m[0].length });
    return blocked.sort((a, b) => a.start - b.start);
  }

  function* bounds(source, blocked) {
    const negated = negatedAt(source, /([!?;:\n]|(?<!\d)\.|\.(?!\d))|\b(?:not|no(?![ \t]+(?:more|fewer|less)[ \t]+than\b)|never|cannot|neither|nor|roughly|approximately|about|almost|barely)\b|n['’]t\b/giu);
    let next = 0;
    for (const m of source.matchAll(pattern)) {
      const [phrase, word, symbol, literal, suffix] = m;
      const start = m.index, end = start + phrase.length;
      while (blocked[next]?.end <= start) next++;
      if (blocked[next]?.start < end || negated(start)) continue;
      if (uncertain(source.slice(Math.max(0, start - 2), start), source.slice(end), symbol)) continue;
      const digits = key(literal);
      const sign = word ? signs[word.toLowerCase().replace(/[ \t]+/gu, ' ')]
        : ({ '>=': '≥', '<=': '≤' }[symbol] || symbol);
      const value = (words.includes(literal.toLowerCase()) ? digits : literal) + (suffix ? '%' : '');
      yield { bound: { phrase, sign, value }, start, end, digits,
        operatorEnd: start + (word || symbol).length, valueStart: end - literal.length - (suffix || '').length };
    }
  }

  function frequencies(text, regex, normalize) {
    const counts = new Map();
    for (const [raw] of text.matchAll(regex)) {
      const value = normalize(raw);
      counts.set(value, (counts.get(value) || 0) + 1);
    }
    return counts;
  }

  function comparisonAt(source, quote, range) {
    if (!source || !quote || source.length > 12000 || (range && source.slice(range.start, range.end) !== quote)) return null;
    const selected = !range && selectedValue(quote);
    if (!range && !selected) return null;
    const counts = !range && frequencies(source, sourceNumbers, key);
    let result = null;
    for (const { bound, start, end, digits, operatorEnd, valueStart } of bounds(source, exclusions(source))) {
      if (range) {
        if (!(range.start <= start && range.end >= operatorEnd)
          && !(range.start <= valueStart && range.end >= end)) continue;
      } else if (selected !== key(bound.value) || counts.get(digits) !== 1) continue;
      if (result) return null;
      result = bound;
    }
    return result;
  }

  function comparisonGuide(source) {
    if (!source || source.length > 12000) return null;
    const blocked = exclusions(source);
    if (!bounds(source, blocked).next().done) return 'quantity';
    const plain = source.replace(/\b(?:rather|other)[ \t]+than\b/giu, m => ' '.repeat(m.length));
    let next = 0;
    for (const m of plain.matchAll(/\bthan\b/giu)) {
      while (blocked[next]?.end <= m.index) next++;
      if (!blocked[next] || blocked[next].start > m.index) return 'direction';
    }
    return null;
  }

  // The translation is a reason to flag a discrepancy, never the source of
  // a replacement. Match a number once on each side, keeping percent units.
  const operators = {
    '不得超过': '≤', '不超过': '≤', '不大于': '≤', '不多于': '≤', '不高于': '≤', '最多': '≤', '至多': '≤',
    '不得少于': '≥', '不少于': '≥', '不低于': '≥', '不小于': '≥', '至少': '≥', '最少': '≥',
    '小于或等于': '≤', '小于等于': '≤', '大于或等于': '≥', '大于等于': '≥',
    '大于': '>', '超过': '>', '多于': '>', '高于': '>', '少于': '<', '低于': '<', '小于': '<',
  };
  const zhPattern = new RegExp(String.raw`(?:(${Object.keys(operators).join('|')})[ \t]*)?(${number}|[零一两二三四五六七八九十百千万亿点]+)([ \t]*[%％])?(以上|以下)?`, 'gu');

  function translatedBounds(translation) {
    const translated = new Map();
    const negated = negatedAt(translation, /([，,。；;：！？\n])|[不没未非勿禁无]/gu);
    for (const m of translation.matchAll(zhPattern)) {
      const [all, op, literal, percent, suffix] = m;
      const id = /\d/u.test(literal) ? key(literal) : String(han.indexOf(literal.replace('两', '二')));
      const rest = translation.slice(m.index + all.length);
      const ambiguous = translated.has(id) || Boolean(op) === Boolean(suffix)
        || negated(m.index) || continuation.test(rest)
        || /^[ \t]*(?:分之|[十百千万亿余多点倍％])/u.test(rest);
      translated.set(id, ambiguous ? null : { percent: Boolean(percent), sign: op ? operators[op] : suffix === '以上' ? '≥' : '≤' });
    }
    return translated;
  }

  // A short clause used to draw conclusions needs positive evidence of
  // the same bound. Ordinary prose only gets a warning for a proven mismatch.
  const boundaryWord = new RegExp(Object.keys(operators).join('|') + '|以上|以下', 'u');
  function preservesBound(source, translation) {
    const found = [...bounds(source, exclusions(source))];
    if (!found.length) return !boundaryWord.test(translation);
    if (found.length !== 1) return false;
    const { bound, digits } = found[0];
    const target = translatedBounds(translation).get(digits);
    return target?.sign === bound.sign && target.percent === bound.value.endsWith('%');
  }

  function boundaryConflicts(source, translation) {
    if (!source || !translation || source.length > 12000 || translation.length > 12000
      || /[`$\\]/u.test(translation)) return [];
    const found = [...bounds(source, exclusions(source))];
    if (!found.length) return [];
    const counts = frequencies(source, sourceNumbers, key);
    const translated = translatedBounds(translation);
    const conflicts = [];
    for (const { bound, digits } of found) {
      const target = translated.get(digits);
      if (counts.get(digits) === 1 && target && target.percent === bound.value.endsWith('%')
        && target.sign !== bound.sign) conflicts.push(bound);
    }
    return conflicts;
  }

  function describeComparison({ phrase, sign, value }, selectedEnglish, image = false) {
    const includes = sign === '≥' || sign === '≤' ? '含' : '不含';
    const expression = sign + ' ' + value;
    const origin = image ? '图中文字' : '原文';
    const lead = `${origin}「${phrase}」对应`;
    const note = `${lead} ${expression}，${includes} ${value}`;
    const detail = !image && selectedEnglish?.trim() === phrase
      ? `${expression} · ${includes} ${value}` : note;
    return { expression, includes, value, lead, note, detail };
  }

  return { comparisonAt, describeComparison, comparisonGuide, boundaryConflicts, preservesBound };
});
