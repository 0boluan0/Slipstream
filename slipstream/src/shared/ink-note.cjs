'use strict';

// Compare only the two drafts of this one selection. Offsets always
// refer to the unmodified source, including punctuation and delimiters.
(function expose(root) {
  const math = typeof module === 'object' ? require('./reading-math.cjs') : root.readingMath;
  const symbols = typeof module === 'object' ? require('./ink-symbols.cjs') : root.inkSymbols;
  const limit = 256;

  function split(source) {
    const tokens = [];
    let offset = 0;
    const prose = end => {
      for (const m of source.slice(offset, end).matchAll(/[A-Za-z]+|\d+|[^\s]/gu)) {
        const start = offset + m.index;
        tokens.push({ start, end: start + m[0].length, key: m[0] });
        if (tokens.length > limit) return;
      }
    };
    for (const { start, end, tex, display } of math.imageMathRanges(source)) {
      prose(start);
      if (tokens.length >= limit) return null;
      // Ignore TeX spacing only when commands remain separate and there
      // are no literal text runs. Never normalise the actual source.
      const body = /\\(?:text|operatorname|mbox)/u.test(tex)
        ? tex : tex.match(/\\[a-zA-Z]+|\\.|[^\s]/gu);
      tokens.push({ start, end, math: Array.isArray(body) && body, key: JSON.stringify([display, body]) });
      offset = end;
    }
    prose(source.length);
    return tokens.length <= limit ? tokens : null;
  }

  function ranges(tokens, changed) {
    const spans = [];
    for (const i of changed) {
      if (i && changed.has(i - 1)) spans.at(-1).end = tokens[i].end;
      else spans.push({ start: tokens[i].start, end: tokens[i].end });
    }
    return spans;
  }

  // A prime after a script or a grouped expression need not belong to
  // the nearest letter. Only label a bare base with an identical tail.
  function primePair(a, b) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    while (a[i - 1] === "'") i--;
    if (!i || !/^[a-zA-Z]$/u.test(a[i - 1])) return null;
    if (i > 1 && !/^[-+({,;=<>\s]$/u.test(a[i - 2])) return null;
    const end = tokens => {
      let n = i;
      while (tokens[n] === "'") n++;
      return n;
    };
    const j = end(a), k = end(b);
    if (j === k || Math.max(j, k) - i > 3 || a[j] === '_' || a[j] === '^'
      || a.length - j !== b.length - k || a.slice(j).some((value, d) => value !== b[k + d])) return null;
    return [a.slice(i - 1, j).join(''), b.slice(i - 1, k).join('')];
  }

  // Only name a specific symbol if both corresponding expressions
  // differ by exactly one replaceable token. Highlight all other changes
  // at word or expression level, including insertions and missing text.
  function contrast(a, b) {
    if (!a || !b) return null;
    if (a.length !== b.length) return primePair(a, b);
    let found = null;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (found) return null;
      found = [a[i], b[i]];
    }
    return found;
  }

  function compare(source, other) {
    if (source === other) return { same: true, first: [], second: [] };
    const unmarked = { same: false, first: [], second: [] };
    if (typeof source !== 'string' || typeof other !== 'string' || source.length > 1800 || other.length > 1800) return unmarked;
    const a = split(source), b = split(other);
    if (!a || !b) return unmarked;
    const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        table[i][j] = a[i].key === b[j].key ? 1 + table[i + 1][j + 1]
          : Math.max(table[i][j + 1], table[i + 1][j]);
      }
    }
    const first = new Set(), second = new Set();
    for (let i = 0, j = 0; i < a.length || j < b.length;) {
      if (i < a.length && j < b.length && a[i].key === b[j].key) { i++; j++; }
      else if (i < a.length && (j === b.length || table[i + 1][j] >= table[i][j + 1])) first.add(i++);
      else second.add(j++);
    }
    const result = { same: !first.size && !second.size, first: ranges(a, first), second: ranges(b, second) };
    if (first.size === 1 && second.size === 1) {
      const i = first.values().next().value, j = second.values().next().value;
      if (i === j) result.contrast = contrast(a[i].math, b[j].math);
    }
    return result;
  }

  // Preserve the source spelling outside one explicit range, even
  // when it has an attached equation number or repeats elsewhere.
  function patch(source, start, candidate) {
    if (typeof source !== 'string' || source.length > 10000 || !Number.isInteger(start)
      || typeof candidate !== 'string' || candidate.length > 512) return null;
    const row = math.mathRanges(source).find(r => r.start === start);
    const parts = math.mathRanges(candidate);
    const part = parts[0];
    if (!row || parts.length !== 1 || !part.display || candidate.trim() !== candidate.slice(part.start, part.end)
      || /\\(?:tag|eqno|label|href|html\w*|url|includegraphics)\b/u.test(part.tex + ' ' + row.tex)) return null;
    const before = source.slice(start, row.end);
    const size = (before.length - row.tex.length) / 2;
    const tex = part.tex.trim();
    const after = before.slice(0, size) + tex + before.slice(-size);
    const next = source.slice(0, start) + after + source.slice(row.end);
    if (next.length > 10000) return null;
    const edited = math.mathRanges(next).find(r => r.start === start);
    if (edited?.end !== start + after.length || edited.tex !== tex) return null;
    return { next, before, after, same: row.tex.trim() === tex };
  }

  // Offer one explicit alternative when a Latin variable changes case.
  // Count only parsed symbols. Command names and text are never rewritten.
  function caseChoice(source, start, candidate) {
    if (typeof source !== 'string' || source.length > 10000 || !Number.isSafeInteger(start)) return null;
    const original = math.mathRanges(source).find(row => row.start === start);
    const before = original && symbols.editable('$$' + original.tex + '$$');
    const after = symbols.editable(candidate);
    if (!before || !after || /\\math[a-z]+\b/u.test(original.tex + ' ' + candidate)) return null;
    const letters = new Set(before.tokens.filter(t => /^[A-Za-z]$/u.test(t.raw)).map(t => t.raw.toLowerCase()));
    let option = null;
    for (const letter of letters) {
      const match = token => token.raw.toLowerCase() === letter;
      const a = before.tokens.filter(match), b = after.tokens.filter(match);
      const keep = a[0].raw;
      if (a.length !== b.length || a.some((t, i) => t.raw !== keep || t.level !== b[i].level)) continue;
      const changes = b.filter(t => t.raw !== keep);
      if (!changes.length) continue;
      if (option) return null;
      let adjusted = candidate;
      for (const item of changes) {
        adjusted = adjusted.slice(0, item.start) + keep + adjusted.slice(item.end);
      }
      const result = patch(source, start, adjusted);
      if (!result || result.same) return null;
      option = { keep, read: changes[0].raw, count: changes.length, patch: result };
    }
    return option;
  }

  const api = { compare, patch, caseChoice };
  if (typeof module === 'object') module.exports = api;
  else root.inkNote = api;
})(typeof window === 'undefined' ? globalThis : window);
