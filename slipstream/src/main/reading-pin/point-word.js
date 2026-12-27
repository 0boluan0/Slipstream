'use strict';

// An alternative to selecting a word and moving to the selection bar.
// Preview a native range without changing the reader's text selection.
window.installPointLookup = function installPointLookup(readSelection, lookup) {
  const key = 'reader-point';
  let pointer = null;
  let hover = null;
  let pressed = null;

  function clear() {
    if (!hover) return;
    CSS.highlights.delete(key);
    hover.paragraph.removeAttribute('data-word');
    hover = null;
  }

  function reset() {
    clear();
    pointer = null;
    pressed = null;
  }

  function wordAt(x, y) {
    if (!window.getSelection()?.isCollapsed || document.querySelector(':popover-open, dialog[open]')) return;
    const hit = document.elementFromPoint(x, y);
    const paragraph = hit?.closest('.source-paragraph, #clarify-source');
    if (!paragraph || hit.closest('button, a, [data-source-end], [data-code="true"]')) return;
    const caret = document.caretPositionFromPoint(x, y);
    const node = caret?.offsetNode;
    if (node?.nodeType !== Node.TEXT_NODE || !paragraph.contains(node)) return;

    // The caret may be at either edge of the letter. Confirm a hit against
    // a real glyph run, not the nearest word in the margin. Limit the scan
    // even when a long passage was pasted as one text node.
    const start = Math.max(0, caret.offset - 100);
    const nearby = node.data.slice(start, caret.offset + 100);
    const words = /[\p{L}\p{N}\p{M}_]+(?:['’\u2010\u2011-][\p{L}\p{N}\p{M}_]+)*/gu;
    for (const match of nearby.matchAll(words)) {
      const text = match[0];
      const left = start + match.index;
      if (left > caret.offset) break;
      if (left + text.length < caret.offset || text.length > 96
        || !/^\p{Script=Latin}[\p{Script=Latin}\p{M}0-9'’\u2010\u2011-]*$/u.test(text)) continue;
      const range = new Range();
      range.setStart(node, left);
      range.setEnd(node, left + text.length);
      if (![...range.getClientRects()].some(r => x >= r.left && x < r.right && y >= r.top && y < r.bottom)) continue;
      const target = readSelection(range);
      if (!target || target.translated || target.text !== text || target.segment.code) return;
      const { source } = target.segment;
      const { start: from, end } = target.choice;
      // A term or a search highlight can split a word into two DOM nodes.
      if (paragraph.dataset.mathSource !== source || /[\p{L}\p{M}\p{N}_-]$/u.test(source.slice(0, from))
        || /^[\p{L}\p{M}\p{N}_-]/u.test(source.slice(end))) return;
      return { ...target, range, paragraph, node };
    }
  }

  function show(x, y) {
    clear();
    hover = wordAt(x, y);
    if (!hover) return;
    CSS.highlights.set(key, new window.Highlight(hover.range));
    hover.paragraph.dataset.word = '';
  }

  const pointing = e => e.altKey && !e.metaKey && !e.shiftKey && !e.ctrlKey;
  const moved = e => Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 4;
  document.addEventListener('mousemove', e => {
    pointer = [e.clientX, e.clientY];
    if (pressed && (moved(e) || !pointing(e))) pressed = null;
    if (!pointing(e) || e.buttons) return clear();
    show(...pointer);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Alt' || !pointing(e)) { clear(); pressed = null; return; }
    if (!e.repeat && pointer) show(...pointer);
  });
  document.addEventListener('keyup', e => { if (!pointing(e)) reset(); });
  document.addEventListener('mousedown', e => {
    pressed = null;
    if (!pointing(e) || e.button !== 0 || e.detail > 1) return;
    show(e.clientX, e.clientY);
    if (!hover) return;
    e.preventDefault();
    pressed = { ...hover, x: e.clientX, y: e.clientY };
  });
  document.addEventListener('click', e => {
    if (!pressed) return;
    const first = pressed;
    const valid = pointing(e) && e.button === 0 && !moved(e);
    reset();
    if (!valid) return;
    const last = wordAt(e.clientX, e.clientY);
    if (!last || last.node !== first.node || last.text !== first.text || last.revision !== first.revision
      || last.choice.start !== first.choice.start || last.choice.fromComparison !== first.choice.fromComparison) return;
    e.preventDefault();
    lookup(last.choice, last.inComparison ? null : last.range);
  });
  window.addEventListener('blur', reset);
  window.addEventListener('resize', reset);
  document.addEventListener('mouseleave', reset);
  document.addEventListener('pointercancel', reset);
  document.addEventListener('scroll', reset, true);
};

// Reuse the exact hit, including its occurrence after any equation. The
// original Range follows layout changes and never replaces a text selection.
window.markPointLookup = function markPointLookup(area, range, quote) {
  if (!area.contains(range.commonAncestorContainer) || range.toString() !== quote) return;
  CSS.highlights.set('reader-word', new window.Highlight(range));
  const line = range.getBoundingClientRect();
  const box = area.getBoundingClientRect();
  if (!line.height || !box.height) return;
  if (line.top < box.top || line.bottom > box.bottom) {
    area.scrollTop += (line.top + line.bottom - box.top - box.bottom) / 2;
  }
};
