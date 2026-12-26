'use strict';

// Distances are CSS pixels. Keep one line on the next page where possible.
// A negative step returns to the top. Ignore fractional scroll rounding.
function answerStep(below, height, line, top) {
  if (height <= 0) return 0;
  if (below <= 1) return top > 1 ? -top : 0;
  return Math.min(below, height, Math.max(line, height - line));
}

function createReadingComparison(markOriginal) {
  const get = id => document.getElementById(id);
  const panel = get('lookup-panel'), body = get('lookup-body');
  const source = get('clarify-source'), answer = get('lookup-meaning');
  const toggle = get('clarify-compare'), more = get('answer-scroll');
  const heading = panel.querySelector('.lookup-heading');
  const math = window.createReadingMathControls([source], '原文中的', source);
  source.after(math.bar);
  let restoreReading, enabled = false, frame = 0;
  let mark, centeredAt;

  // A reader may deliberately scroll away from the match to read its
  // context. Only recenter from the last automatic position, accounting
  // for a scrollbar clamped by a newly shortened passage.
  function reflow() {
    math.refresh();
    if (!mark || !source.clientHeight) return;
    const limit = source.scrollHeight - source.clientHeight;
    if (centeredAt != null && Math.abs(Math.min(centeredAt, limit) - source.scrollTop) > 1) return;
    const box = mark.getBoundingClientRect();
    source.scrollTop += box.top - source.getBoundingClientRect().top
      - Math.max(2, (source.clientHeight - box.height) / 2);
    centeredAt = source.scrollTop;
  }
  new ResizeObserver(reflow).observe(source);

  // Leave the answer, question and any selection notes in view. The
  // excerpt can use the remaining space without increasing the card size.
  function fitSource() {
    if (source.hidden || !body.clientHeight || getComputedStyle(body).overflowY !== 'auto') return;
    let space = body.clientHeight - 8;
    for (const child of body.children) {
      if (child === source || !child.offsetHeight) continue;
      const style = getComputedStyle(child);
      space -= child.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
    }
    source.style.setProperty('--source-space', Math.max(0, Math.floor(space)) + 'px');
  }
  const sizing = new ResizeObserver(fitSource);
  sizing.observe(body);
  for (const child of body.children) if (child !== source) sizing.observe(child);

  function remember(...elements) {
    const positions = elements.map(el => [el, el.scrollLeft, el.scrollTop]);
    return () => positions.forEach(([el, left, top]) => el.scrollTo(left, top));
  }

  // A second lookup from the highlighted text temporarily replaces this comparison.
  function bookmark() {
    const restore = remember(source, body, panel, document.scrollingElement);
    const restoreMath = math.bookmark();
    const original = restoreReading;
    return () => {
      restoreReading = original;
      restore();
      restoreMath();
    };
  }

  function show(segment, range, imageMath) {
    if (!segment && source.hidden) return;
    if (segment && source.hidden) restoreReading = remember(get('scroll-area'), body, panel, document.scrollingElement);
    toggle.setAttribute('aria-expanded', String(Boolean(segment)));
    toggle.textContent = segment ? '回到正文' : '对照原文';
    source.hidden = !segment;
    mark = null;
    if (!segment) {
      delete source.dataset.segmentId;
      window.renderReadingMath(source, '');
      math.refresh();
      restoreReading?.();
      restoreReading = null;
      allowPaging(false);
      return;
    }
    // Render the existing segment, never text reconstructed from the answer.
    source.dataset.segmentId = segment.id;
    window.renderReadingMath(source, segment.source, { imageMath });
    math.refresh();
    fitSource();
    source.scrollTop = body.scrollTop = panel.scrollTop = 0;
    if (range) {
      mark = markOriginal(source, range);
      centeredAt = null;
      reflow();
    }
    const box = source.getBoundingClientRect();
    if (box.bottom > window.innerHeight || box.top < 0) source.scrollIntoView({ block: 'start' });
  }

  function update(page = false) {
    if (!enabled || !source.offsetHeight || !answer.offsetHeight) {
      more.hidden = true;
      source.classList.remove('keep-source');
      return;
    }
    // Short cards scroll the whole panel. Taller cards leave the composer
    // outside the answer scroller. Only pin the quote with room to read below.
    const pane = getComputedStyle(body).overflowY === 'auto' ? body : panel;
    const line = parseFloat(getComputedStyle(answer).lineHeight);
    const canStick = pane === body || getComputedStyle(heading).position === 'static';
    source.classList.toggle('keep-source', canStick && pane.clientHeight >= source.offsetHeight + 3 * line);
    const rect = pane.getBoundingClientRect();
    const top = Math.max(rect.top, source.getBoundingClientRect().bottom, heading.getBoundingClientRect().bottom);
    // Ignore the trailing space from line-height when all the text fits.
    const text = new Range();
    text.selectNodeContents(answer);
    const below = text.getBoundingClientRect().bottom - rect.bottom;
    const step = answerStep(below, rect.bottom - top, line, pane.scrollTop);
    more.hidden = !step;
    const label = step > 0 ? '继续读回答 ↓' : '回到开头 ↑';
    if (more.textContent !== label) more.textContent = label;
    if (page && step) pane.scrollTop += step;
  }

  function schedule() {
    if (!enabled || frame) return;
    frame = requestAnimationFrame(() => { frame = 0; update(); });
  }

  function allowPaging(allowed) {
    enabled = allowed;
    if (enabled) schedule();
    else update();
  }

  const observer = new ResizeObserver(schedule);
  for (const el of [source, answer, panel, body]) observer.observe(el);
  for (const pane of [body, panel]) pane.addEventListener('scroll', schedule, { passive: true });
  more.onclick = () => update(true);
  return { show, bookmark, allowPaging, reflow };
}

if (typeof module === 'object' && module.exports) module.exports = { answerStep };
else window.createReadingComparison = createReadingComparison;
