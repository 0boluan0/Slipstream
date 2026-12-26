'use strict';

// Shared by the local renderer and paragraph splitter. Delimiters are retained
// in source/storage; only display nodes are replaced with mathematical layout.
(function expose(root) {
  function escaped(text, index) {
    let count = 0;
    while (index > 0 && text[--index] === '\\') count += 1;
    return count % 2 === 1;
  }
  function mathRanges(text) {
    const ranges = [];
    for (let i = 0; i < text.length; i += 1) {
      if (escaped(text, i)) continue;
      if (text[i] === '`') {
        const marker = text.startsWith('```', i) ? '```' : '`';
        const end = text.indexOf(marker, i + marker.length);
        i = end < 0 ? text.length : end + marker.length - 1;
        continue;
      }
      const pair = text.startsWith('$$', i) ? ['$$', '$$', true]
        : text.startsWith('\\[', i) ? ['\\[', '\\]', true]
          : text.startsWith('\\(', i) ? ['\\(', '\\)', false]
            : text[i] === '$' ? ['$', '$', false] : null;
      if (!pair) continue;
      let end = text.indexOf(pair[1], i + pair[0].length);
      while (end >= 0 && escaped(text, end)) end = text.indexOf(pair[1], end + pair[1].length);
      if (end < 0) continue;
      const tex = text.slice(i + pair[0].length, end);
      // OCR sometimes pads a single-dollar formula. Only accept padding
      // with positive evidence of TeX. Preserve every character for copying
      // and for mapping a click in the preview back to the editor.
      const padded = pair[0] === '$' && /^\s|\s$/u.test(tex);
      if (padded && !/(?<![\p{L}\d])(?:\\[a-zA-Z]{2,}\b|[a-zA-Zα-ωΑ-Ω]\s*[_^]\s*[{a-zA-Z0-9])/u.test(tex)) continue;
      const number = /^\d+(?:[.,]\d+)?$/u.test(tex);
      // A minus between prices is not mathematical evidence on its own.
      // Require a closed parenthesized difference with a literal variable.
      const difference = /^\d+(?:[.,]\d+)?[ \t]*\([ \t]*(?:\d+|[a-zA-Zα-ωΑ-Ω])[ \t]*[-−][ \t]*(?:\d+|[a-zA-Zα-ωΑ-Ω])[ \t]*\)$/u;
      const coefficient = /^\d+(?:[.,]\d+)?[A-Za-z]$/u.test(tex)
        || (difference.test(tex) && /[a-zA-Zα-ωΑ-Ω]/u.test(tex) && !/\d/u.test(text[end + 1] || ''));
      if (!tex.trim() || (pair[0] === '$' && (/[\r\n]/u.test(tex)
        || (/^\d/u.test(tex) && !number && !coefficient && !/[\\_^=+*/<>|{}]/u.test(tex))
        || (number && /\d/u.test(text[end + 1] || ''))))) continue;
      const ownLine = padded && /(?:^|\n)[ \t]*$/u.test(text.slice(0, i))
        && /^[.,;:!?。，；：！？]?[ \t]*(?:\r?\n|$)/u.test(text.slice(end + 1));
      ranges.push({ start: i, end: end + pair[1].length, tex, display: pair[2] || ownLine });
      i = end + pair[1].length - 1;
    }
    return ranges;
  }
  // Display-only. A padded single letter can be OCR whitespace, but a
  // price, a shell prompt or ordinary prose must not turn into a formula.
  function imageDelimitedRanges(text) {
    const ranges = mathRanges(text);
    if (text.includes('`') || !/\$[ \t]/u.test(text)) return ranges;
    const symbols = new Set();
    for (const { display, tex } of ranges) {
      if (!display || !/[=<>≤≥]/u.test(tex)) continue;
      const expression = tex.replace(/\\(?:text\w*|operatorname|mathrm)\s*\{[^{}]*\}/gu, ' ');
      for (const name of expression.matchAll(/(?<![\\\p{L}])([a-zA-Zα-ωΑ-Ω])(?!\p{L})/gu)) symbols.add(name[1]);
    }
    if (!symbols.size) return ranges;
    const padded = [];
    let index = 0;
    for (const m of text.matchAll(/(?<![\\$\w])\$([ \t]+([a-zA-Zα-ωΑ-Ω])[ \t]+)\$(?![$\w])/gu)) {
      if (!symbols.has(m[2])) continue;
      const start = m.index, end = start + m[0].length;
      while (ranges[index]?.end <= start) index++;
      if (ranges[index]?.start < end) continue;
      padded.push({ start, end, tex: m[1], display: false });
    }
    return padded.length ? ranges.concat(padded).sort((a, b) => a.start - b.start) : ranges;
  }

  // A visual reading can lose the math delimiters on an isolated line.
  // Preserve that uncertain transcript literally. Do not guess missing TeX,
  // a formula name, or a verbal interpretation. Prose still needs translation.
  function bareDisplay(text) {
    if (text.length > 512 || /[\r\n\x60;:!?]|\\(?:text|begin|end)\b/u.test(text)
      || !/[=^_]|\\(?:frac|sqrt|sum|int|prod)\b/u.test(text)) return false;
    const rest = text
      .replace(/\\mathrm\s*\{\s*[a-zA-Z]{1,4}\s*\}/gu, 'x')
      .replace(/\\[A-Za-z]+|\\[,;!|]/gu, ' ')
      .replace(/\b[A-Za-z]{2,}(?=\s*\()/gu, 'f');
    return !/[A-Za-z]{2}/u.test(rest)
      && /^[a-zA-Zα-ωΑ-Ω0-9.,=+\-*/^_(){}[\]$| ~]+$/u.test(rest);
  }

  function standaloneImageTex(text) {
    return !/[$]|\\[()[\]]|[+*=^_/-]\s*$/u.test(text)
      && /\\(?:frac|sqrt|sum|int|prod|log|exp|mathrm|operatorname)(?![A-Za-z])/u.test(text)
      && bareDisplay(text);
  }

  // An image transcription may retain subscripts but omit its math markers.
  // Typeset only a complete short equality with indices on both sides. Never
  // use a visual inference to protect, validate, store or rewrite the source.
  function imageMathRanges(text) {
    if (standaloneImageTex(text)) return [{ start: 0, end: text.length, tex: text, display: true }];
    if (/[`$\\]/u.test(text) || !text.includes('=')) return imageDelimitedRanges(text);
    const formulas = [];
    const atom = /^[A-Za-zα-ωΑ-Ω](?:[_^](?:[A-Za-z0-9α-ωΑ-Ω]|\{[A-Za-z0-9α-ωΑ-Ω]\})){0,2}$/u;
    const equation = /(?:^|[\s，。；：,:])([A-Za-zα-ωΑ-Ω][_^][A-Za-z0-9α-ωΑ-Ω{}^_]{1,13}[ \t]{0,6}=[ \t]{0,6}[A-Za-z0-9α-ωΑ-Ω{}^_+\- \t]{2,120})(?=$|[。！？，：,]|\.(?:$|(?=\s)))/gmu;
    for (const match of text.matchAll(equation)) {
      const tex = match[1].trimEnd();
      const [left, right] = tex.split('=').map(side => side.trim());
      if (!atom.test(left) || !/[_^]/u.test(right) || !/[-+^]/u.test(tex)) continue;
      const factors = right.split(/[ \t]*[+-][ \t]*|[ \t]+/u);
      if (factors.some(part => !atom.test(part) && !/^\d{1,6}$/u.test(part))) continue;
      if (/([_^])(?:[A-Za-z0-9α-ωΑ-Ω]|\{[A-Za-z0-9α-ωΑ-Ω]\})\1/u.test(tex)) continue;
      const start = match.index + match[0].length - match[1].length;
      formulas.push({ start, end: start + tex.length, tex, display: false });
    }
    return formulas;
  }
  function firstInvalidMathDelimiter(text, { inline = false } = {}) {
    const complete = inline ? new Map(mathRanges(text).map(range => [range.start, range.end])) : null;
    for (let i = 0; i < text.length; i += 1) {
      if (escaped(text, i)) continue;
      if (complete?.has(i)) { i = complete.get(i) - 1; continue; }
      if (text[i] === '`') {
        const marker = inline ? /^`+/u.exec(text.slice(i))[0] : text.startsWith('```', i) ? '```' : '`';
        const end = text.indexOf(marker, i + marker.length);
        i = end < 0 ? text.length : end + marker.length - 1;
        continue;
      }
      const pair = text.startsWith('$$', i) ? ['$$', '$$']
        : text.startsWith('\\[', i) ? ['\\[', '\\]']
          : text.startsWith('\\(', i) ? ['\\(', '\\)']
            // shortcut: ambiguous bare $x and numeric amounts stay prose; expand only with evidence of missed math.
            : inline && text[i] === '$' && /^(?:\\[A-Za-z]+|[A-Za-zα-ωΑ-Ω]\s*[_^=])/u.test(text.slice(i + 1))
              ? ['$', '$'] : null;
      if (!pair) continue;
      let end = text.indexOf(pair[1], i + pair[0].length);
      while (end >= 0 && escaped(text, end)) end = text.indexOf(pair[1], end + pair[1].length);
      if (end < 0 || !text.slice(i + pair[0].length, end).trim()) return pair[0];
      i = end + pair[1].length - 1;
    }
    return '';
  }
  function needsMathReview(text) {
    return mathRanges(text).length > 0 || standaloneImageTex(text) || /[∑∫∂∇√∞≠≤≥∈∉⊂⊆∪∩₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(text)
      || /\b(?:E|P|Var|Cov)\s*[[(]|\b[A-Za-zα-ωΑ-Ω]\s*[_^=]|\\(?:frac|sum|int|sqrt|begin)\b/u.test(text);
  }
  function isMathOnly(text) {
    const ranges = mathRanges(text);
    if (!ranges.length) return false;
    let prose = '';
    let offset = 0;
    for (const range of ranges) { prose += text.slice(offset, range.start); offset = range.end; }
    return /^[\s.,;:，。；：]*$/u.test(prose + text.slice(offset));
  }
  // Display-only. Some short answers quote a symbol from the expression
  // without delimiters. Require the whole token on both sides, including
  // spacing and braces. Never rewrite the answer or infer missing symbols.
  function quotedSymbolRanges(answer, source) {
    if (!source || /[`$]|\\[[\]()]/u.test(answer) || !isMathOnly(source)) return [];
    const parts = mathRanges(source);
    if (parts.length !== 1 || !parts[0].display) return [];
    const symbols = /(?<![\\\w^/:])(?:\\[A-Za-z]{2,16} [A-Za-z]{1,4}|[A-Za-z](?:[_^](?:[A-Za-z0-9]|\{[A-Za-z0-9]{1,5}\})){1,2})(?![\w^{\\])/gu;
    const copies = new Set(Array.from(parts[0].tex.matchAll(symbols), match => match[0]));
    const ranges = [];
    for (const { 0: tex, index: start } of answer.matchAll(symbols)) {
      if (copies.has(tex)) ranges.push({ start, end: start + tex.length, tex, display: false });
    }
    return ranges;
  }
  function bareFontCommand(tex) {
    return /(?<![\\A-Za-z])(boldsymbol|mathbf|mathbb|mathcal|mathscr|mathsf|mathtt|mathit|mathrm)\b(?=\s*(?:\{|[A-Za-z\\]))/u.exec(tex)?.[1] || '';
  }
  function firstBareFontCommand(text) {
    for (const range of mathRanges(text)) {
      const command = bareFontCommand(range.tex);
      if (command) return command;
    }
    return '';
  }
  function repairBareFontCommands(tex) {
    return tex.replace(/(?<![\\A-Za-z])(?:boldsymbol|mathbf|mathbb|mathcal|mathscr|mathsf|mathtt|mathit|mathrm)\b(?=\s*(?:\{|[A-Za-z\\]))/gu,
      (command) => `\\${command}`);
  }
  function displayEquationParts(tex) {
    const tag = /^(.*)\\tag\s*\{([^{}]+)\}\s*$/su.exec(tex);
    if (tag) return { body: tag[1], label: `(${tag[2]})` };
    // Plain TeX puts a right-hand number after \eqno. Interpret it for
    // display only; source offsets and the copied expression stay untouched.
    const eqno = /^(.*)\\eqno\s*(\([^{}\\\n]+\)|\{[^{}\\\n]+\}|[\w.-]+)\s*$/su.exec(tex);
    if (eqno) return { body: eqno[1], label: eqno[2].replace(/^\{(.*)\}$/su, '$1') };
    return { body: tex, label: null };
  }
  // An extra number comes from two local observations of the original
  // pixels. Scope it to one complete expression, including its delimiters.
  function numberedExpression(value, annotation) {
    if (!annotation) return null;
    const { literal, text } = annotation;
    if (!literal || typeof text !== 'string' || text.length > 18
      || !/^\([A-Za-z]?\d+(?:[.-]\d+)*[a-z]?\)$/u.test(text)
      || value.includes(text) || /\\(?:tag|eqno|label)\b/u.test(value)) return null;
    const at = value.indexOf(literal);
    if (at < 0 || at !== value.lastIndexOf(literal)
      || /^[.,;:!?。，；：！？]?\s*[（(][A-Za-z]?\d/u.test(value.slice(at + literal.length))) return null;
    return mathRanges(value).find(r => r.start === at && r.end === at + literal.length) ?? null;
  }
  function withEquationNumber(value, annotation) {
    const range = numberedExpression(value, annotation);
    if (!range) return value;
    return value.slice(0, range.start) + '$$' + range.tex + ' \\tag{' + annotation.text.slice(1, -1)
      + '}$$' + value.slice(range.end);
  }
  const api = { mathRanges, imageMathRanges, quotedSymbolRanges, bareDisplay, firstInvalidMathDelimiter, needsMathReview, isMathOnly, displayEquationParts,
    numberedExpression, withEquationNumber,
    firstBareFontCommand, repairBareFontCommands };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.readingMath = api;
})(globalThis);
