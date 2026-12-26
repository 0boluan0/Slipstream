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
  const details = get('compare-translation'), translation = get('clarify-translation');
  const toggle = get('clarify-compare'), more = get('answer-scroll');
  const heading = panel.querySelector('.lookup-heading');
  const math = window.createReadingMathControls([source], '原文中的', source);
  source.after(math.bar);
  const translatedMath = window.createReadingMathControls([translation], '本段译文里的');
  translation.after(translatedMath.bar);
  new ResizeObserver(translatedMath.refresh).observe(translation);
  let restoreReading, enabled = false, frame = 0;
  let mark, centeredAt, sentenceNote;
  let translationAnchor;

  function centerPhrase(excerpt, phrase) {
    const box = phrase.getBoundingClientRect();
    excerpt.scrollTop += box.top - excerpt.getBoundingClientRect().top
      - Math.max(2, (excerpt.clientHeight - box.height) / 2);
  }

  function atPosition(node, top) {
    const limit = node.scrollHeight - node.clientHeight;
    return Math.abs(Math.min(top, limit) - node.scrollTop) <= 1;
  }

  // A reader may deliberately scroll away from the match to read its
  // context. Only recenter from the last automatic position, accounting
  // for a scrollbar clamped by a newly shortened passage.
  function reflow() {
    math.refresh();
    if (!mark || !source.clientHeight) return;
    if (centeredAt != null && !atPosition(source, centeredAt)) return;
    centerPhrase(source, mark);
    centeredAt = source.scrollTop;
  }
  new ResizeObserver(reflow).observe(source);

  // Leave the answer, question and any selection notes in view. The
  // excerpt can use the remaining space without increasing the card size.
  function fitSource() {
    if (source.hidden || !body.clientHeight || getComputedStyle(body).overflowY !== 'auto') return;
    let space = body.clientHeight - 8;
    for (const child of body.children) {
      // The optional translation comes after the answer. It can scroll into
      // view but must never shrink an already readable English excerpt.
      if (child === source || child === details || !child.offsetHeight) continue;
      const style = getComputedStyle(child);
      space -= child.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
    }
    source.style.setProperty('--source-space', Math.max(0, Math.floor(space)) + 'px');
  }
  const sizing = new ResizeObserver(() => { fitSource(); schedule(); });
  sizing.observe(body);
  for (const child of body.children) if (child !== source) sizing.observe(child);

  function remember(...elements) {
    const positions = elements.map(el => [el, el.scrollLeft, el.scrollTop]);
    return () => positions.forEach(([el, left, top]) => el.scrollTo(left, top));
  }

  // A second lookup from the highlighted text temporarily replaces this comparison.
  function bookmark(fromTranslation) {
    const expanded = details.open;
    const restore = remember(source, translation, body, panel, document.scrollingElement);
    const restoreMath = math.bookmark();
    const restoreTranslationMath = translatedMath.bookmark();
    const original = restoreReading;
    const assume = sentenceNote?.querySelector('.condition-check[open]') && source.dataset.assume;
    function resume() {
      restoreReading = original;
      details.open = expanded && !details.hidden;
      restore();
      restoreMath();
      restoreTranslationMath();
      return fromTranslation && details.open ? translation : source;
    }
    return { assume, resume };
  }

  function prepareTranslation(segment, range, imageMath) {
    translationAnchor = null;
    details.open = false;
    details.hidden = !segment?.translation || segment.translation === segment.source;
    if (details.hidden) {
      delete translation.dataset.segmentId;
      window.renderReadingMath(translation, '');
      return;
    }
    translation.dataset.segmentId = segment.id;
    window.renderReadingMath(translation, segment.translation, { imageMath });
    if (range) markOriginal(translation, range);
    translation.scrollTop = 0;
  }

  function expandIfRoom() {
    if (details.hidden || getComputedStyle(body).overflowY !== 'auto'
      || source.scrollHeight > source.clientHeight + 1 || body.scrollHeight > body.clientHeight + 1) return;
    details.open = true;
    translatedMath.refresh();
    if ([translation, body, panel].some(node => node.scrollHeight > node.clientHeight + 1)) details.open = false;
  }

  details.ontoggle = () => {
    const selection = getSelection();
    if (!details.open) translationAnchor = null;
    if (!details.open && translation.contains(selection?.anchorNode)) selection.removeAllRanges();
    schedule();
  };
  // A late window resize can wrap the highlighted words onto new lines.
  // Follow them only until the reader scrolls the excerpt or the outer pane.
  function revealTranslation() {
    if (details.hidden || !details.open) return;
    update();
    const focus = translation.querySelector('.original-phrase, .original-math');
    if (focus) centerPhrase(translation, focus);
    const fits = details.offsetHeight < scrollPane().clientHeight - 16;
    (fits ? details : focus || details.querySelector('summary')).scrollIntoView({ block: 'nearest' });
    // Crossing the compact breakpoint transfers scrolling between two
    // elements. Only the one the reader could have moved counts here.
    translationAnchor = focus && [translation, scrollPane()].map(node => [node, node.scrollTop]);
  }

  const translationSize = new ResizeObserver(() => {
    if (!translationAnchor) return;
    if (translationAnchor.every(([node, top]) => atPosition(node, top))) revealTranslation();
    else translationAnchor = null;
  });
  for (const node of [translation, body, panel]) translationSize.observe(node);

  // Restoring a comparison, unlike opening it, keeps its bookmark.
  details.querySelector('summary').onclick = () => {
    if (!details.open) requestAnimationFrame(revealTranslation);
  };

  function show(segment, { range, translationRange, imageMath, hasNotes, image, answered, assume }) {
    if (!segment && source.hidden) return;
    if (segment && source.hidden) restoreReading = remember(get('scroll-area'), body, panel, document.scrollingElement);
    toggle.setAttribute('aria-expanded', String(Boolean(segment)));
    toggle.textContent = segment ? '回到正文' : '对照原文';
    source.hidden = !segment;
    delete source.dataset.assume;
    mark = null;
    if (sentenceNote) {
      sizing.unobserve(sentenceNote);
      sentenceNote.remove();
    }
    sentenceNote = null;
    prepareTranslation(segment, translationRange, imageMath);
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
    if (hasNotes && !range) {
      sentenceNote = window.annotateReadingSentence(source, image, assume);
      if (sentenceNote) {
        source.after(sentenceNote);
        sizing.observe(sentenceNote);
      }
    }
    math.refresh();
    fitSource();
    source.scrollTop = body.scrollTop = panel.scrollTop = 0;
    if (range) {
      mark = markOriginal(source, range);
      centeredAt = null;
      reflow();
    }
    if (answered) expandIfRoom();
    const box = source.getBoundingClientRect();
    if (box.bottom > window.innerHeight || box.top < 0) source.scrollIntoView({ block: 'start' });
  }

  const scrollPane = () => getComputedStyle(body).overflowY === 'auto' ? body : panel;
  function update(page = false) {
    if (!enabled || !source.offsetHeight || !answer.offsetHeight) {
      more.hidden = true;
      source.classList.remove('keep-source');
      return;
    }
    // Short cards scroll the whole panel. Taller cards leave the composer
    // outside the answer scroller. Only pin the quote with room to read below.
    const pane = scrollPane();
    const line = parseFloat(getComputedStyle(answer).lineHeight);
    const canStick = pane === body || getComputedStyle(heading).position === 'static';
    const check = sentenceNote?.querySelector('.condition-check[open]');
    const belowSource = Math.max(3 * line, details.open ? details.offsetHeight + 16 : 0,
      check ? check.offsetHeight + 16 : 0);
    source.classList.toggle('keep-source', canStick && pane.clientHeight >= source.offsetHeight + belowSource);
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
  for (const el of [source, answer, details, panel, body]) observer.observe(el);
  for (const pane of [body, panel]) pane.addEventListener('scroll', schedule, { passive: true });
  more.onclick = () => update(true);
  return { show, bookmark, allowPaging, reflow };
}

if (typeof module === 'object' && module.exports) module.exports = { answerStep };
else window.createReadingComparison = createReadingComparison;
