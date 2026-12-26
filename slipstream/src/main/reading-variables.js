'use strict';

// The device reader can copy simple variable names in context. Only opt in
// when every expression is an isolated, unambiguous single-letter $...$.
// A different letter, a changed count, or moving letters into a different
// sentence must take the existing masked repair route.
const single = /\$[A-Za-z]\$/gu;
const unsupported = /[`\\]|\[\[SLIPSTREAM_MATH_|https?:\/\/|www\./iu;

function inventory(text, segmenter) {
  const sentences = segmenter.segment(text);
  return Array.from(sentences, ({ segment }) => (segment.match(single) || []).sort().join(''));
}

// When all dollar signs disappear, recover only punctuation around *existing*
// isolated letters. No inference from position, English words, code or units.
function delimitProse(value) {
  if (!/^[\p{Script=Han}A-Za-z ，。！？、：；（）\n]+$/u.test(value)
    || /[A-Za-z]{2}|[A-Za-z] +[A-Za-z]/u.test(value)) return null;
  return value.replace(/[A-Za-z]/gu, letter => '$' + letter + '$');
}

function localVariables(source, parts) {
  if (!parts.length || parts.length > 24 || source.length > 1600 || unsupported.test(source)
    || parts.some(p => !/^\$[A-Za-z]\$$/u.test(p.original))
    || source.replace(single, '').includes('$')) return null;
  const expected = inventory(source, new Intl.Segmenter('en', { granularity: 'sentence' }));
  const chinese = new Intl.Segmenter('zh', { granularity: 'sentence' });
  const multi = new Set(parts.map(p => p.original)).size > 1;

  return (value, complete = true) => {
    if (!value || value.length > 4000 || unsupported.test(value)) return null;
    if (!value.includes('$')) {
      if (!multi || !complete) return null;
      value = delimitProse(value);
      if (!value) return null;
    }
    if (value.replace(single, '').includes('$') || value.includes('$$')) return null;
    const actual = inventory(value, chinese);
    if (complete ? actual.length !== expected.length : actual.length >= expected.length) return null;
    return actual.every((letters, i) => letters === expected[i]) ? value : null;
  };
}

module.exports = { localVariables };
