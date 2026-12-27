'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');
const { editable } = require('../../shared/ink-symbols.cjs');

// The formula reader can insert spaces between every token, even around
// subscripts. Never remove a control word's delimiter or a visible space.
// Require the same restricted grammar as the editor and identical KaTeX
// layout. A skipped or invalid display stays available for manual review.
function compactDisplay(source) {
  if (source.length > 512) return source;
  const [part, other] = mathRanges(source);
  if (!part?.display || part.start || part.end !== source.length || other) return source;
  const { tex } = part;
  if (/%|\\\s/u.test(tex)) return source;
  const compact = tex.replace(/(\\[A-Za-z]+)\s+(?=[A-Za-z])|\s+/gu, (_, command) => command ? command + ' ' : '');
  if (compact === tex) return source;
  const result = source.slice(0, 2) + compact + source.slice(-2);
  if (!editable(result)) return source;
  try {
    const katex = require('katex');
    const render = value => katex.renderToString(value, {
      displayMode: true, output: 'html', trust: false, strict: 'ignore',
      throwOnError: true, maxExpand: 500, maxSize: 10,
    });
    if (render(tex) === render(compact)) return result;
  } catch { /* The ordinary review will explain invalid markup. */ }
  return source;
}

module.exports = { compactDisplay };
