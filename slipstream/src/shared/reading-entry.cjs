'use strict';

// Shared by the card and the local translation protocol. Treat punctuation,
// formulas, clauses, negation, comparisons and quantities as ordinary prose.
// Missing a candidate just keeps the usual translation and source controls.
(function expose(root) {
  const context = new Set((
    'and but for nor through over below above under until unless between without before after since because while once '
    + 'than then whether except instead rather when where why how who what which whose that this these those the '
    + 'they them she you its her him our your their are was were been has had have does did can could cannot '
    + 'may might shall should will would must not never only always every each neither either both any all none few '
    + 'many much nearly almost more most less least fewer fewest greater smaller higher lower half twice '
    + 'zero one two three four five six seven eight nine ten first second third'
  ).split(' '));

  function entryKind(text) {
    if (typeof text !== 'string' || text.length > 54
      || !/^[a-z]{3,}(?:-[a-z]{2,})*(?: [a-z]{3,}(?:-[a-z]{2,})*){0,2}$/u.test(text)) return '';
    if (text.split(/[ -]/u).some(token => context.has(token))) return '';
    return text.includes(' ') ? 'phrase' : 'word';
  }

  // Keep native window sizing and the actual headword layout in agreement.
  entryKind.onCard = (state, segments = state.segments) => {
    const segment = segments?.length === 1 && segments[0];
    return Boolean(segment && !segment.code && !segment.sourceVisible && segment.status === 'done'
      && !state.captionOnly && !state.handwriting && state.formulaStatus !== 'uncertain'
      && state.sourceText === segment.source && entryKind(segment.source));
  };

  if (typeof module === 'object' && module.exports) module.exports = entryKind;
  else root.readingEntry = entryKind;
})(globalThis);
