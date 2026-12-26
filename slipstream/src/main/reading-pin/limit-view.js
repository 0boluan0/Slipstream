'use strict';

// A selection can be narrower than a complete number at high zoom. Prefer a
// shorter equivalent or no hint over displaying part of a value.
window.createReadingLimitView = function createReadingLimitView() {
  const short = document.getElementById('selection-limit');
  const detail = document.getElementById('clarify-limit');
  let choices = [];

  function fit() {
    if (short.hidden || !short.clientWidth) return;
    for (const text of choices) {
      if (short.textContent !== text) short.textContent = text;
      if (short.scrollWidth <= short.clientWidth) break;
    }
  }
  new ResizeObserver(fit).observe(short);

  function describe(state, segment, quote, range) {
    if (!segment || segment.code || !quote || (state.imageReading && state.formulaStatus === 'uncertain')) return null;
    const bound = window.readingLimits.comparisonAt(segment.source, quote, range);
    if (!bound) return null;
    const { phrase, sign, value } = bound;
    const includes = sign === '≥' || sign === '≤' ? '含' : '不含';
    const expression = sign + ' ' + value;
    const origin = state.imageReading ? '图中文字' : '原文';
    return { expression, includes, value, note: `${origin}「${phrase}」对应 ${expression}，${includes} ${value}` };
  }

  function selection(state, segment, quote, range) {
    const match = describe(state, segment, quote, range);
    short.hidden = !match;
    if (!match) {
      choices = [];
      short.textContent = '';
      short.removeAttribute('title');
      short.removeAttribute('aria-label');
      return;
    }
    const { expression, includes, value, note } = match;
    const compact = expression.replace(' ', '');
    const label = range ? '' : '原文 ';
    choices = [label + expression + ' · ' + includes + ' ' + value, label + compact + ' ' + includes,
      compact + '\n' + includes, includes + '等号', includes, ''];
    short.title = note;
    short.setAttribute('aria-label', note);
    fit();
  }

  function explanation(state, segment) {
    const match = segment && describe(state, segment, state.lookup?.quote, state.lookup?.originalRange);
    detail.hidden = !match;
    if (detail.textContent !== (match?.note || '')) detail.textContent = match?.note || '';
  }

  return { selection, explanation };
};
