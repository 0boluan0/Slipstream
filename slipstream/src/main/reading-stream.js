'use strict';

const { mathRanges, firstInvalidMathDelimiter } = require('../shared/reading-math.cjs');

// Read only a top-level string. A split escape or nested field is never UI text.
function stringFieldPrefix(raw, field) {
  if (typeof raw !== 'string' || raw.length > 45000 || !raw.trimStart().startsWith('{')) return null;
  let depth = 0, key = null, expectingKey = false, expectingValue = false;
  for (let i = 0; i < raw.length; i++) {
    const character = raw[i];
    if (character === '"') {
      const start = i;
      let end = i + 1;
      while (end < raw.length && raw[end] !== '"') {
        if (raw[end] === '\\') {
          const width = raw[end + 1] === 'u' ? 6 : 2;
          if (end + width > raw.length) break;
          end += width;
        } else end++;
      }
      const closed = raw[end] === '"';
      let value;
      try { value = JSON.parse(raw.slice(start, end) + '"'); } catch { return null; }
      if (depth === 1 && expectingKey) {
        if (!closed) return null;
        key = value; expectingKey = false;
      } else if (depth === 1 && expectingValue) {
        if (key === field) {
          // Let the JSON parser verify all syntax before this value, including
          // commas/colons and complete nested values, before displaying a prefix.
          try { JSON.parse(raw.slice(0, start) + '""}'); } catch { return null; }
          return { text: value, complete: closed };
        }
        expectingValue = false;
      }
      if (!closed) return null;
      i = end;
    } else if (character === '{' || character === '[') {
      depth++;
      if (depth === 1) expectingKey = true;
    } else if (character === '}' || character === ']') {
      depth--;
      if (!depth) break;
    } else if (depth === 1 && character === ':') expectingValue = true;
    else if (depth === 1 && character === ',') {
      key = null; expectingKey = true; expectingValue = false;
    }
  }
  return null;
}

function readablePrefix({ text, complete }) {
  if (/[\b\f\r\t\v]/u.test(text)) return '';
  const ends = [...text.matchAll(/[。！？\n]/gu)].map(match => match.index + 1);
  if (complete) ends.push(text.length);
  for (const end of ends.reverse()) {
    const candidate = text.slice(0, end).trim();
    let prose = candidate;
    for (const range of mathRanges(candidate).reverse()) prose = prose.slice(0, range.start) + prose.slice(range.end);
    // Do not flash half a formula, a placeholder, or a split Unicode character.
    if (!candidate || /(?<!\\)\$|\\[()[\]]|\[\[SLIPSTREAM_MATH_|[\uD800-\uDBFF]$/u.test(prose)
      || firstInvalidMathDelimiter(candidate, { inline: true })) continue;
    return candidate;
  }
  return '';
}

module.exports = { stringFieldPrefix, readablePrefix };
