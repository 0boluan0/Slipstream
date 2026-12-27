'use strict';

// A block already supplies its own line breaks. Keep adjacent source
// whitespace in the offset map without adding empty lines to the card.
function appendProse(element, text, afterBlock, beforeBlock) {
  const addGap = gap => {
    if (!gap) return;
    const span = document.createElement('span');
    span.hidden = true;
    span.textContent = gap;
    element.append(span);
  };
  const left = afterBlock ? text.length - text.trimStart().length : 0;
  const right = beforeBlock ? Math.max(left, text.trimEnd().length) : text.length;
  addGap(text.slice(0, left));
  // The punctuation can arrive in the next streaming chunk. Keep it in
  // prose so that selecting just the formula still copies just the TeX.
  const last = element.lastChild;
  if (last?.classList?.contains('math-inline') && !last.classList.contains('math-fallback')) {
    const ending = /^[,.;:!?)\]，。！？、；：）》」』】]+/u.exec(text)?.[0];
    if (ending) {
      const run = document.createElement('span');
      run.className = 'math-joined';
      run.dataset.sourceStart = last.dataset.sourceStart;
      run.dataset.sourceEnd = last.dataset.sourceEnd;
      run.style.setProperty('--ending', Math.min(3, ending.length) + 'em');
      last.replaceWith(run);
      run.append(last);
    }
  }
  if (right > left) element.append(document.createTextNode(text.slice(left, right)));
  addGap(text.slice(right));
}

function touchesDisplayBoundary(range, previous) {
  // A later chunk can finish a detached tag, add punctuation, or start
  // prose on the tag's line, in which case it is no longer an equation tag.
  return range.display && (range.end >= previous.length ||
    /^[\s.,;:!?。，；：！？]*(?:\([\d.]*\)?\s*)?$/u.test(previous.slice(range.end)));
}

// Model output enters as text. Only KaTeX may create mathematical markup;
// external resources and HTML extensions stay disabled.
const answerSources = new WeakMap();
window.renderReadingMath = (element, value = '', { append = false, imageMath = false, annotation, quotedFrom } = {}) => {
  // A verified number in the screenshot belongs only to the identical,
  // unique expression in this paragraph. Do not change text or offsets.
  const printedRange = window.readingMath.numberedExpression(value, annotation);
  const mark = printedRange ? printedRange.start + annotation.text : undefined;
  const sameMode = element.hasAttribute('data-image-math') === imageMath && element.dataset.equationMark === mark
    && answerSources.get(element) === quotedFrom;
  if (sameMode && element.dataset.mathSource === value) return;
  if (quotedFrom) answerSources.set(element, quotedFrom);
  else answerSources.delete(element);
  const previous = sameMode ? element.dataset.mathSource : undefined;
  if (mark) element.dataset.equationMark = mark;
  else delete element.dataset.equationMark;
  element.toggleAttribute('data-image-math', imageMath);
  let ranges = imageMath ? window.readingMath.imageMathRanges(value) : window.readingMath.mathRanges(value);
  if (!ranges.length && quotedFrom) ranges = window.readingMath.quotedSymbolRanges(value, quotedFrom);
  // New prose can turn a provisional unmarked equation back into plain text.
  const continuing = append && previous && value.startsWith(previous)
    && (!imageMath || !element.querySelector('.math-inline, .math-block') || /[$\\]/u.test(previous))
    && !ranges.some(range => (range.start < previous.length && range.end > previous.length)
      || touchesDisplayBoundary(range, previous));
  element.dataset.mathSource = value;
  if (!continuing) element.replaceChildren();
  let offset = continuing ? previous.length : 0;
  let afterBlock = false;
  for (const range of ranges) {
    if (range.end <= offset) continue;
    const printed = range.start === printedRange?.start ? annotation.text : null;
    const display = range.display || Boolean(printed);
    appendProse(element, value.slice(offset, range.start), afterBlock, display);
    const node = document.createElement('span');
    node.className = display ? 'math-block' : 'math-inline';
    // A display equation occupies its own line. Put an immediately following
    // sentence mark on that line rather than leaving it alone below the tag.
    // Keep the original string and source offsets for selection/copy.
    const punctuation = display ? /^[.,;:!?。，；：！？]/u.exec(value.slice(range.end))?.[0] || '' : '';
    const { body, label } = display
      ? window.readingMath.displayEquationParts(range.tex) : { body: range.tex, label: null };
    const end = range.end + punctuation.length;
    const detached = display && label === null && !/\\(?:tag|eqno)\b/u.test(body)
      ? /^[ \t]*(?:\r?\n[ \t]*){0,2}(\(\d{1,4}(?:\.\d{1,4}){0,2}\))(?=[ \t]*(?:\r?\n|$))/u.exec(value.slice(end))
      : null;
    const equationNumber = label ?? detached?.[1] ?? printed;
    const sourceEnd = end + (detached?.[0].length || 0);
    node.dataset.sourceStart = range.start;
    node.dataset.sourceEnd = sourceEnd;
    node.title = value.slice(range.start, sourceEnd);
    try {
      const alignedEnd = punctuation ? /\\end\{aligned\}\s*$/u.exec(body) : null;
      const latex = !punctuation ? body : alignedEnd
        ? `${body.slice(0, alignedEnd.index).replace(/\s*\\\\\s*$/u, '')}\\;\\text{${punctuation}}${alignedEnd[0]}`
        : `${body}\\;\\text{${punctuation}}`;
      const target = equationNumber !== null ? document.createElement('span') : node;
      if (equationNumber !== null) { node.classList.add('math-tagged'); target.className = 'math-scroll'; }
      window.katex.render(latex, target, { displayMode: display, throwOnError: true,
        trust: false, strict: 'ignore', maxExpand: 500, maxSize: 10, output: 'htmlAndMathml' });
      if (equationNumber !== null) {
        const label = document.createElement('span');
        label.className = 'math-tag';
        label.textContent = equationNumber;
        node.append(target, label);
      }
    } catch {
      node.className += ' math-fallback';
      node.textContent = value.slice(range.start, sourceEnd);
      node.title = '此公式暂时无法排版，已保留 LaTeX 原文。';
    }
    element.append(node);
    offset = sourceEnd;
    afterBlock = display;
  }
  appendProse(element, value.slice(offset), afterBlock, false);
};

// KaTeX contains both visual markup and MathML. DOM text lengths therefore do
// not match the source. Resolve a selection against direct rendered fragments,
// snapping any partial formula selection to its complete original expression.
window.readingMathSelection = (element, range) => {
  const source = element.dataset.mathSource;
  if (range.collapsed || typeof source !== 'string' || !element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;
  function sourceOffset(container, offset, end) {
    let position = 0;
    const children = [...element.childNodes];
    for (const [index, node] of children.entries()) {
      if (container === element && offset === index) return position;
      const math = node.nodeType === Node.ELEMENT_NODE && node.dataset.sourceEnd;
      const length = math ? Number(node.dataset.sourceEnd) - Number(node.dataset.sourceStart) : node.textContent.length;
      if (container === node && node.nodeType === Node.TEXT_NODE) return position + offset;
      if (node.contains(container)) {
        // A selection can start or end halfway through a highlight or a
        // condition clause. These wrappers contain a single literal run.
        if (!math && (node.tagName === 'MARK' || node.hasAttribute('data-clause')) && container === node.firstChild
          && container.nodeType === Node.TEXT_NODE) return position + offset;
        if (container === node && offset === 0) return position;
        if (container === node && offset === node.childNodes.length) return position + length;
        return position + (end ? length : 0);
      }
      position += length;
    }
    return container === element && offset === children.length ? position : null;
  }
  const start = sourceOffset(range.startContainer, range.startOffset, false);
  const end = sourceOffset(range.endContainer, range.endOffset, true);
  return start === null || end === null || start >= end ? null : { start, end, text: source.slice(start, end) };
};

// Direct children represent the source in order. Each KaTeX fragment
// stands for one original formula, irrespective of its generated HTML.
window.readingRangeParts = function* readingRangeParts(container, { start, end }) {
  let offset = 0;
  for (const node of [...container.childNodes]) {
    const limit = Number(node.dataset?.sourceEnd) || offset + node.textContent.length;
    if (start < limit && end > offset && !node.hidden) {
      yield { node, from: Math.max(0, start - offset), to: Math.min(limit, end) - offset };
    }
    offset = limit;
    if (limit >= end) break;
  }
};

window.markReadingRange = function markReadingRange(container, bounds) {
  for (const { node, from, to } of window.readingRangeParts(container, bounds)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const range = new Range();
      range.setStart(node, from);
      range.setEnd(node, to);
      const phrase = document.createElement('mark');
      phrase.className = 'original-phrase';
      range.surroundContents(phrase);
    } else node.classList.add('original-math');
  }
  return container.querySelector('.original-phrase, .original-math');
};
