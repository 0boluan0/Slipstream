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
    return window.readingLimits.describeComparison(bound, range ? quote : undefined, state.imageReading);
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
    if (detail.textContent !== (match?.detail || '')) detail.textContent = match?.detail || '';
    if (match && match.note !== match.detail) detail.title = match.note;
    else detail.removeAttribute('title');
  }

  function checkTranslation(node, state, segment) {
    const translation = segment.status === 'done' && !segment.code && !(state.imageReading && state.formulaStatus === 'uncertain')
      ? segment.translation : '';
    if (node.boundaryFor === translation && node.boundarySource === segment.source && node.boundaryImage === state.imageReading) return;
    node.boundaryFor = translation;
    node.boundarySource = segment.source;
    node.boundaryImage = state.imageReading;
    const warnings = window.readingLimits.boundaryConflicts(segment.source, translation);
    const note = node.boundaryNotice;
    note.hidden = !warnings.length;
    note.textContent = warnings.length ? '请核对译文范围。' : '';
    for (const bound of warnings) {
      const { lead, expression, includes, value } = window.readingLimits.describeComparison(bound, undefined, state.imageReading);
      const comparison = document.createElement('span');
      comparison.textContent = expression + '，';
      const endpoint = document.createElement('span');
      endpoint.textContent = includes + ' ' + value + '。';
      note.append(lead + ' ', comparison, endpoint);
    }
  }

  return { selection, explanation, checkTranslation };
};
