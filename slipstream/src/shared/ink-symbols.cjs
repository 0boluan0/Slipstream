'use strict';

// Work only on bounded math ranges. The original string, not
// the typeset order of numerator/denominator, owns the replacement offsets.
(function expose(root) {
  const math = typeof module === 'object' ? require('./reading-math.cjs') : root.readingMath;
  const pairs = [
    ['alpha', 'α'], ['beta', 'β'], ['gamma', 'γ'], ['delta', 'δ'], ['epsilon', 'ϵ'], ['varepsilon', 'ε'],
    ['zeta', 'ζ'], ['eta', 'η'], ['theta', 'θ'], ['vartheta', 'ϑ'], ['iota', 'ι'], ['kappa', 'κ'],
    ['lambda', 'λ'], ['mu', 'μ'], ['nu', 'ν'], ['xi', 'ξ'], ['pi', 'π'], ['varpi', 'ϖ'], ['rho', 'ρ'],
    ['varrho', 'ϱ'], ['sigma', 'σ'], ['varsigma', 'ς'], ['tau', 'τ'], ['upsilon', 'υ'], ['phi', 'ϕ'],
    ['varphi', 'φ'], ['chi', 'χ'], ['psi', 'ψ'], ['omega', 'ω'],
    ['Gamma', 'Γ'], ['Delta', 'Δ'], ['Theta', 'Θ'], ['Lambda', 'Λ'], ['Xi', 'Ξ'], ['Pi', 'Π'],
    ['Sigma', 'Σ'], ['Upsilon', 'Υ'], ['Phi', 'Φ'], ['Psi', 'Ψ'], ['Omega', 'Ω'],
    ['infty', '∞'], ['partial', '∂'], ['nabla', '∇'], ['ell', 'ℓ'],
    ['leq', '≤'], ['geq', '≥'], ['neq', '≠'], ['approx', '≈'], ['equiv', '≡'], ['pm', '±'],
    ['mp', '∓'], ['cdot', '⋅'], ['times', '×'], ['div', '÷'], ['in', '∈'], ['to', '→'],
    ['int', '∫'], ['iint', '∬'], ['iiint', '∭'], ['oint', '∮'], ['sum', '∑'], ['prod', '∏'],
    ['cup', '∪'], ['cap', '∩'], ['bigcup', '⋃'], ['bigcap', '⋂'],
  ];
  const spellings = new Map(pairs.map(([code, label]) => [label, '\\' + code]));
  spellings.set('−', '-');
  const labels = new Map(Array.from(spellings, ([label, raw]) => [raw, label]));
  labels.set('\\le', '≤');
  labels.set('\\ge', '≥');
  labels.set('\\ne', '≠');
  labels.set('\\rightarrow', '→');
  const functions = new Set(('sin cos tan log ln exp sinh cosh min max lim sup inf ' +
    'int iint iiint oint sum prod bigcup bigcap cup cap left right cdots ldots dots ' +
    'lceil rceil lfloor rfloor langle rangle lvert rvert lVert rVert vert Vert parallel ' +
    'quad qquad big Big bigg Bigg').split(' '));
  const groups = new Set(('sqrt frac tfrac dfrac binom hat widehat tilde widetilde bar vec overline underline ' +
    'dot ddot mathsf mathbf mathit mathbb mathcal mathrm').split(' '));
  const marks = new Set(['hat', 'bar', 'tilde', 'vec', 'dot', 'ddot', 'widehat', 'widetilde', 'overline']);
  const letter = /^[a-zA-Zα-ωΑ-Ωϵϕϑϱϖℓ]$/u;

  // Only offer to change an accent when it covers just this letter.
  function accent(before, after, label, groupsOpen) {
    if (!letter.test(label)) return null;
    const wrap = /\\([a-z]+)\s*\{\s*$/u.exec(before);
    if (!groupsOpen.at(-1)?.accent) return groupsOpen.some(group => group.accent) ? null : { name: '' };
    if (!wrap || !marks.has(wrap[1]) || groupsOpen.slice(0, -1).some(group => group.accent)) return null;
    const close = /^\s*\}/u.exec(after);
    if (!close || /[_^]$/u.test(before.slice(0, wrap.index))) return null;
    return { name: wrap[1], prefix: wrap[0].length, suffix: close[0].length };
  }

  const levels = { base: '', super: '^', sub: '_' };
  const numberOrLetter = /^(?:[a-zA-Z]|\d{1,7}(?:\.\d{1,7})?|[=+<>-])$/u;

  function formula(text) {
    if (typeof text !== 'string' || text.length > 512 || !/^(?:\\\[|\$\$)/u.test(text.trim())) return null;
    const parts = math.mathRanges(text);
    return parts.length === 1 && parts[0].display && !text.slice(0, parts[0].start).trim()
      && !text.slice(parts[0].end).trim() ? parts[0] : null;
  }

  // Questions index variables and operands. The handwriting editor can
  // also target an integral sign or other operator on its own.
  function identify(source) { return scan(source, 'variables'); }
  function editable(source) { return scan(source, 'operators'); }

  // The symbol picker treats −q as one target. Comparisons keep the minus
  // and q separate so a change in sign cannot hide a change in letter case.
  function correction(source) { return scan(source, 'correction'); }

  // A note may contain the same expression several times, with different
  // delimiters. Address each symbol in the complete, unmodified string.
  function note(source) {
    if (typeof source !== 'string' || source.length > 10000) return null;
    const parts = [], tokens = [];
    for (const part of math.mathRanges(source)) {
      if (part.tex.length > 508) continue;
      const parsed = scan(source, 'correction', part);
      if (!parsed) continue;
      parts.push({ start: part.start, display: part.display, first: tokens.length,
        tagged: parsed.tagged, tokens: parsed.tokens });
      tokens.push(...parsed.tokens);
      if (tokens.length > 128 || parts.length > 16) return null;
    }
    return tokens.length ? { source, parts, tokens } : null;
  }

  const numeral = /^\d{1,7}(?:\.\d{1,7})?$/u;
  function scalar(label) {
    return numeral.test(label) || (letter.test(label) && (spellings.has(label) || /^[a-zA-Z]$/u.test(label)));
  }

  function scan(source, mode, range) {
    const operators = mode !== 'variables';
    const part = range || formula(source);
    if (!part) return null;
    const { tex } = part;
    const offset = part.start + (part.end - part.start - tex.length) / 2;
    const tokens = [], groupsOpen = [];
    let start = 0, tagged = '';
    // No macros, HTML, colours, font commands with bare arguments or
    // arbitrary text. A skipped expression remains editable as full LaTeX.
    const pattern = /\\begin\{array\}\{\s*(?:c\s*){1,9}\}|\\end\{array\}|\\(?:begin|end)\{[bpvVB]?matrix\}|\\[A-Za-z]+|\\.|[0-9]+(?:\.[0-9]+)?|./gu;
    let skip = 0;
    for (const match of tex.matchAll(pattern)) {
      const index = match.index;
      if (index < skip) continue;
      let raw = match[0], negative = '';
      const before = tex.slice(0, index);
      if (range && raw === '\\text') {
        const plain = /^\\text\{[a-zA-Z0-9 ,.!()-]{1,64}\}/u.exec(tex.slice(index));
        if (!plain) return null;
        skip = index + plain[0].length;
        continue;
      }
      // Treat a lone negative index as one unit. Never group subtraction
      // in a multi-term exponent or change which base owns a script.
      if (mode === 'correction' && raw === '-' && /[_^]\{$/u.test(before)) {
        const single = /^-(\\[a-zA-Z]+|[a-zA-Z]|\d{1,7}(?:\.\d{1,7})?)(?=\})/u.exec(tex.slice(index));
        if (single && scalar(labels.get(single[1]) || single[1])) {
          raw = single[0];
          negative = '−' + (labels.get(single[1]) || single[1]);
          skip = index + raw.length;
        }
      }
      const after = tex.slice(index + raw.length);
      if (raw === '{') {
        const pair = /\\(?:[td]?frac|binom)\s*$/u.test(before);
        const script = /[_^]\s*$/u.exec(before)?.[0].trim() || groupsOpen.at(-1)?.script;
        const command = /\\([a-z]+)\s*$/u.exec(before)?.[1];
        groupsOpen.push({ pair, script, accent: marks.has(command) });
        continue;
      }
      if (raw === '}') {
        const open = groupsOpen.pop();
        if (!open || (open.pair && !/^\s*\{/u.test(after))) return null;
        continue;
      }
      if (/^[_^]$/u.test(raw) && /^\s+/u.test(after)) return null;
      // A centred array preamble contains alignment instructions, never symbols.
      if (/^\\(?:begin|end)\{array\}/u.test(raw)) continue;
      if (/^(?:[ \t\n,;.:/()[\]|!_^&]|\\[\\,;!{} :|]|\\(?:begin|end)\{[bpvVB]?matrix\})$/u.test(raw)) continue;
      if (raw.startsWith('\\')) {
        if (functions.has(raw.slice(1)) && !(operators && labels.has(raw))) continue;
        if (groups.has(raw.slice(1))) {
          if (!/^\s*\{/u.test(after)) return null;
          continue;
        }
      }
      if (!negative && !labels.has(raw) && !numberOrLetter.test(raw)) return null;
      const bare = /[_^]$/u.test(before);
      if (bare && /^\d./u.test(raw)) return null;
      const bracketed = /[_^]\{$/u.test(before) && after.startsWith('}');
      const script = bare || bracketed;
      const marker = bare ? before.at(-1) : groupsOpen.at(-1)?.script;
      const level = !marker ? 'base' : marker === '^' ? 'super' : 'sub';
      // Lifting the first index out of v_i^k would attach k to i.
      const followedByScript = /^\s*[_^]/u.test(bracketed ? after.slice(1) : after);
      const previous = tokens.at(-1);
      const label = negative || labels.get(raw) || raw;
      const signable = script && (Boolean(negative) || scalar(label));
      const adjacent = previous?.end === offset + index && previous.level === 'base'
        && letter.test(previous.label) && letter.test(label);
      const canShift = !negative && !followedByScript && (script || (!marker && adjacent) || (!groupsOpen.length && /[a-zA-Z0-9})\]]$/u.test(before)
        && !/^[=+<>-]$/u.test(raw)));
      const from = offset + index;
      tokens.push({ raw, label, start: from, end: from + raw.length, level, canShift, bare, bracketed, signable,
        accent: accent(before, after, label, groupsOpen) });
      if (tokens.length > 64) return null;
      // Render this copy only into a detached element, with trust disabled.
      // The actual formula and all visible content use the ordinary renderer.
      // A colour group alone moves display limits to the side. Preserve
      // KaTeX's lower/operator/upper glyph order, including in fractions.
      const limits = /^\\(?:sum|prod|bigcup|bigcap)$/u.test(raw) ? '\\operatorname*' : '';
      tagged += tex.slice(start, index) + limits + '{\\textcolor{#9f48' + tokens.length.toString(16).padStart(2, '0') + '}{' + raw + '}}';
      start = index + raw.length;
    }
    return groupsOpen.length || !tokens.length ? null : { source, tokens, tagged: tagged + tex.slice(start) };
  }

  function change(parsed, index, value, level, mark) {
    const item = parsed?.tokens[index];
    if (!item || typeof value !== 'string' || !value) return null;
    const negative = /^[-−]./u.test(value);
    if (negative) {
      value = value.slice(1);
      if (!item.signable || !scalar(value) || mark || (level && level !== item.level)) return null;
    }
    if (!numberOrLetter.test(value) && !spellings.has(value)) return null;
    level ??= item.level;
    if (typeof level !== 'string' || !Object.hasOwn(levels, level) || (!item.canShift && level !== item.level)) return null;
    let next = (negative ? '-' : '') + (spellings.get(value) || value);
    let { start, end } = item;
    if (mark != null && mark !== item.accent?.name) {
      if (!item.accent || (mark !== '' && (!marks.has(mark) || !letter.test(value)))) return null;
      if (item.accent.name) {
        start -= item.accent.prefix;
        end += item.accent.suffix;
      }
      if (mark) next = '\\' + mark + '{' + next + '}';
      if (item.bare && level === item.level) next = '{' + next + '}';
    }
    if (level !== item.level) {
      start -= item.bracketed ? 2 : item.bare ? 1 : 0;
      if (item.bracketed) end++;
      if (level !== 'base') next = levels[level] + '{' + next + '}';
    } else if (item.bare && (negative || /^\d./u.test(next))) {
      next = '{' + next + '}';
    }
    let before = parsed.source.slice(0, start), after = parsed.source.slice(end);
    if (level !== 'base' && level !== item.level) {
      const opposite = level === 'sub' ? '^' : '_';
      if (before.endsWith(opposite) || /[_^](?:\{[^{}]*\}|\\[A-Za-z]+|[A-Za-z0-9])\s*$/u.test(before)
        || /^\s*[_^]/u.test(after)) return null;
    }
    if (/\\[A-Za-z]+$/u.test(before) && /^[a-zA-Z]/u.test(next)) before += ' ';
    if (/\\[A-Za-z]+$/u.test(next) && /^[a-zA-Z]/u.test(after)) after = ' ' + after;
    return before + next + after;
  }

  function distinct(first, other) {
    const a = formula(first), b = formula(other);
    if (!a || !b) return false;
    const normalized = tex => tex.replace(/\\[td]frac\b/gu, '\\frac')
      .replace(/\\(?:left|right)\b|\\[,!; ]|\s+/gu, '');
    return normalized(a.tex) !== normalized(b.tex);
  }

  function sameSymbol(a, b) {
    return a.label === b.label && a.level === b.level && a.accent?.name === b.accent?.name;
  }

  // A sequence of one-for-one replacements already has a fixed alignment.
  // Looking for a subsequence here can hide one of two swapped letters.
  function changedPositions(first, second) {
    const indices = [];
    first.tokens.forEach((token, i) => {
      if (!second.tokens[i] || !sameSymbol(token, second.tokens[i])) indices.push(i);
    });
    return indices;
  }

  // Align at most 64 tokens per reading. Repeated symbols interspersed
  // between changes still deserve to be shown as a match.
  function differences(first, second) {
    const a = first.tokens, b = second.tokens;
    const count = Array.from({ length: a.length + 1 }, () => new Uint8Array(b.length + 1));
    const same = (i, j) => sameSymbol(a[i], b[j]);
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        count[i][j] = same(i, j) ? 1 + count[i + 1][j + 1] : Math.max(count[i + 1][j], count[i][j + 1]);
      }
    }
    const changed = [];
    for (let i = 0, j = 0; i < a.length;) {
      if (j < b.length && same(i, j)) { i++; j++; }
      else if (j < b.length && count[i][j + 1] > count[i + 1][j]) j++;
      else changed.push(i++);
    }
    return changed;
  }

  // A full stop in each row of a single column could be a decimal point
  // or a gap between handwritten entries. Offer a reversible preview only.
  function matrixShape(source) {
    if (typeof source !== 'string' || !source.includes('\\begin{') || !identify(source)
      || source.match(/\\(?:begin|end)\{/gu)?.length !== 2) return null;
    const match = /(\\begin\{([bpvVB]?matrix)\})([^{}]+)\\end\{\2\}/u.exec(source)
      || /(\\begin\{array\}\{([\sc]+)\})([^{}]+)\\end\{array\}/u.exec(source);
    if (!match) return null;
    const body = match[3];
    const rows = body.split('\\\\');
    const columns = rows[0].split('&').length;
    const fixed = match[1].startsWith('\\begin{array}');
    if (fixed && match[2].replace(/\s+/gu, '').length !== columns) return null;
    if (rows.length > 9 || columns > 9 || rows.some(row => {
      const cells = row.split('&');
      return cells.length !== columns || cells.some(cell => !cell.trim() || /\\$/u.test(cell.trim()));
    })) return null;
    let separate = null;
    if (!fixed && columns === 1 && rows.length > 1 && rows.every(row => /^\s*[-+]?\d+\.\d+\s*$/u.test(row))) {
      const start = match.index + match[1].length;
      const split = rows.map(row => row.replace('.', ' & ')).join('\\\\');
      const next = source.slice(0, start) + split + source.slice(start + body.length);
      if (identify(next)) separate = next;
    }
    return { rows: rows.length, columns, separate };
  }

  function markedLetter(label, mark) {
    if (typeof label !== 'string' || !letter.test(label) || (!spellings.has(label) && !/^[a-zA-Z]$/u.test(label))) return null;
    if (mark !== '' && !marks.has(mark)) return null;
    const raw = spellings.get(label) || label;
    return mark ? '\\' + mark + '{' + raw + '}' : raw;
  }

  const api = { markedLetter, identify, editable, correction, note, change, distinct, differences, changedPositions, matrixShape, singleDisplay: formula };
  if (typeof module === 'object') module.exports = api;
  else root.inkSymbols = api;
})(typeof window === 'undefined' ? globalThis : window);
