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
      const coefficient = /^\d+(?:[.,]\d+)?[A-Za-z]$/u.test(tex);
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
    return mathRanges(text).length > 0 || /[∑∫∂∇√∞≠≤≥∈∉⊂⊆∪∩₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(text)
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
  const api = { mathRanges, firstInvalidMathDelimiter, needsMathReview, isMathOnly, displayEquationParts,
    firstBareFontCommand, repairBareFontCommands };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.readingMath = api;
})(globalThis);
