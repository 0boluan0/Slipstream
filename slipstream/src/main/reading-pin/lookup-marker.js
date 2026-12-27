'use strict';

// The reader can clear the system selection, type a question, or change
// tabs. Paint the confirmed occurrence without splitting selectable text.
window.createLookupMarker = function createLookupMarker(area) {
  const key = 'reader-word';
  const back = document.getElementById('return-to-lookup');
  const panel = document.getElementById('lookup-panel');
  const locate = document.getElementById('lookup-locate');
  let first, activeSequence;
  const equations = new Set();

  function paint(segment, lookup, sequence) {
    if (!lookup || sequence !== activeSequence) back.hidden = true;
    activeSequence = sequence;
    first = null;
    for (const item of equations) item.classList.remove('active-equation');
    equations.clear();
    CSS.highlights.delete(key);

    const bounds = lookup?.translationRange || lookup?.originalRange;
    if (!segment || !bounds || !lookup.quote) return;
    const paragraph = lookup.translationRange ? segment.translation : segment.source;
    const text = paragraph.dataset.mathSource;
    if (!text || text.slice(bounds.start, bounds.end) !== lookup.quote
      || (segment.section.hasAttribute('data-entry') && lookup.quote === text)) return;

    const ranges = [];
    for (const { node, from, to } of window.readingRangeParts(paragraph, bounds)) {
      if (node.dataset?.sourceEnd) {
        first ??= node;
        equations.add(node);
        node.classList.add('active-equation');
        continue;
      }
      // A clause or a cue wraps one literal text run.
      const part = node.nodeType === Node.TEXT_NODE ? node : node.firstChild;
      if (part?.nodeType !== Node.TEXT_NODE || part.length < to || from >= to) continue;
      const range = new Range();
      range.setStart(part, from);
      range.setEnd(part, to);
      first ??= range;
      ranges.push(range);
    }
    if (ranges.length) CSS.highlights.set(key, new window.Highlight(...ranges));
  }

  function reveal(center = false) {
    if (!first) return;
    const line = first.getClientRects()[0];
    const box = area.getBoundingClientRect();
    if (!line?.height || !box.height) return;
    // A very small or zoomed window scrolls the document as a whole. Only
    // an explicit location request can take the reader away from the answer.
    if (center && getComputedStyle(area).overflowY === 'visible') {
      // Keep some following words visible below the selected line.
      window.scrollBy(0, line.top - Math.max(0, innerHeight - 36 - line.height) / 3);
      if (panel.getBoundingClientRect().top >= innerHeight - 40) {
        back.hidden = false;
        back.focus({ preventScroll: true });
      }
    } else if (center || line.top < box.top || line.bottom > box.bottom) {
      area.scrollTop += (line.top + line.bottom - box.top - box.bottom) / 2;
    }
  }

  function forgetReturn() {
    if (!back.hidden && (panel.hidden || panel.getBoundingClientRect().top < innerHeight - 40)) back.hidden = true;
  }
  window.addEventListener('scroll', forgetReturn, { passive: true });
  window.addEventListener('resize', forgetReturn);
  back.onclick = () => {
    back.hidden = true;
    panel.scrollIntoView({ block: 'start' });
    locate.focus({ preventScroll: true });
  };

  return { paint, reveal, get active() { return Boolean(first); } };
};
