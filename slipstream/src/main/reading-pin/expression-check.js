'use strict';

// A short, uncertain expression can share a card with the original pixels.
// Do not replace edge warnings, multi-line passages or manual choices.
window.createExpressionCheck = function createExpressionCheck() {
  const get = id => document.getElementById(id);
  const review = get('review'), frame = get('correction-image-frame'), zoom = get('correction-zoom');
  const original = get('correction-image'), preview = get('expression-preview');
  const paper = get('expression-paper'), typeset = get('expression-typeset');
  const math = window.readingMath;
  const editor = get('source-editor');
  const more = get('ink-more');
  let areas = null, handwriting = '', draft = null;
  const editing = () => Boolean(areas || handwriting);
  const comparing = () => review.hasAttribute('data-compare-ink');

  function setZoom(enlarge) {
    frame.classList.toggle('zoomed', enlarge);
    zoom.setAttribute('aria-pressed', String(enlarge));
    zoom.textContent = enlarge ? (comparing() ? '回到核对' : '看全') : '放大';
  }

  function exitZoom() {
    if (!comparing() || review.hidden || !frame.classList.contains('zoomed')) return false;
    setZoom(false);
    requestAnimationFrame(center);
    zoom.focus({ preventScroll: true });
    return true;
  }

  function toggleZoom() {
    if (!editing()) return false;
    setZoom(!frame.classList.contains('zoomed'));
    requestAnimationFrame(center);
    if (comparing() && frame.classList.contains('zoomed')) frame.focus({ preventScroll: true });
    return true;
  }

  function showMore() {
    if (!comparing() || !preview.clientHeight) return;
    more.hidden = preview.scrollHeight <= preview.clientHeight + 2;
    get('ink-guide').hidden = !more.hidden;
    const end = preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 2;
    more.textContent = end ? '回到开头 ↑' : '继续向下 ↓';
  }

  function center() {
    const { naturalWidth: width, naturalHeight: height } = original;
    if (!editing() || !frame.clientWidth || !frame.clientHeight || !width || !height
      || (areas && (width !== areas.width || height !== areas.height))) return;
    // Use the same image the reader can pan. Keep all margins available
    // even if the detector missed a mark just outside the box.
    const { x, y, w, h } = areas?.boxes[0] || { x: 0, y: 0, w: width, h: height };
    const fit = Math.min(1, frame.clientWidth / (w + 22), frame.clientHeight / (h + 12));
    const enlarged = handwriting ? Math.max(fit * 2, 1) : 1;
    const scale = frame.classList.contains('zoomed') ? enlarged : fit;
    get('correction-image-content').style.width = Math.ceil(width * scale) + 'px';
    frame.scrollLeft = (x + w / 2) * original.clientWidth / width - frame.clientWidth / 2;
    frame.scrollTop = (y + h / 2) * original.clientHeight / height - frame.clientHeight / 2;
  }

  function showTypeset(show) {
    paper.setAttribute('aria-pressed', String(!show));
    typeset.setAttribute('aria-pressed', String(show));
    preview.hidden = !show;
    frame.hidden = zoom.hidden = show;
    if (!show) requestAnimationFrame(center);
  }

  // The first view shows both versions together. Only expose the source
  // editor on request, leaving the draft intact until explicit confirmation.
  function compareDraft(show) {
    setZoom(false);
    review.toggleAttribute('data-compare-ink', show);
    get('ink-label').hidden = get('ink-check').hidden = !show;
    get('expression-tabs').hidden = show || !editing();
    editor.hidden = show;
    showTypeset(false);
    if (show) {
      preview.hidden = false;
      preview.scrollTop = 0;
    }
    get('scroll-area').scrollTop = 0;
  }

  function editInk() {
    if (draft === null) return;
    compareDraft(false);
    updateDraft(editor.value);
    editor.focus({ preventScroll: true });
  }

  function resetDraft() {
    if (draft === null) return false;
    editor.value = draft;
    compareDraft(true);
    updateDraft(draft);
    get('ink-edit').focus({ preventScroll: true });
    return true;
  }

  function render(state, mode, manualSource) {
    const one = state.segments?.length === 1 && state.segments[0];
    const expression = one && state.imageReading && !state.captionOnly && state.formulaStatus === 'uncertain'
      && state.formulaAreas?.boxes.length === 1 && one.source === one.translation && !one.sourceVisible
      && (math.isMathOnly(one.source) || math.bareDisplay(one.source));
    const compare = Boolean(expression && state.phase === 'done' && mode === 'translation'
      && !manualSource.has(one.id) && state.formulaNotice && state.notice?.includes(state.formulaNotice));
    get('scroll-area').toggleAttribute('data-check-display', compare);

    const active = Boolean((expression || state.handwriting) && state.phase === 'review' && state.correctionText != null);
    if (active !== editing()) {
      review.toggleAttribute('data-expression', active);
      get('source-type').hidden = active;
      get('correction-image-content').style.width = '';
      areas = active && !state.handwriting ? state.formulaAreas : null;
      handwriting = active && state.handwriting || '';
      review.toggleAttribute('data-ink', Boolean(handwriting));
      draft = active && state.handwritingDraft ? state.correctionText : null;
      compareDraft(draft !== null);
      if (active) {
        const notes = handwriting === 'note';
        editor.setAttribute('aria-label', notes ? '校正手写图文' : '校正公式，使用 LaTeX');
        preview.setAttribute('aria-label', handwriting ? '手写稿转写预览' : '校正后的公式预览');
        get('ink-label').textContent = notes ? '手写笔记' : '手写公式';
        get('ink-guide').textContent = notes ? '请核对文字和符号' : '请核对符号和上下标';
        review.toggleAttribute('data-ink-note', notes);
      } else {
        editor.removeAttribute('aria-label');
        review.removeAttribute('data-ink-note');
        preview.replaceChildren();
        preview.removeAttribute('data-math-source');
      }
    }
    return compare;
  }

  function updateDraft(text) {
    if (!editing()) return false;
    window.renderReadingMath(preview, text, { imageMath: true });
    if (comparing()) requestAnimationFrame(showMore);
    const broken = math.firstInvalidMathDelimiter(text) || math.firstBareFontCommand(text)
      || preview.querySelector('.math-fallback');
    typeset.textContent = broken ? '检查排版' : '排版';
    typeset.toggleAttribute('data-invalid', Boolean(broken));
    const plainMath = math.isMathOnly(text) || (!handwriting && math.bareDisplay(text));
    get('confirm').textContent = draft !== null
      ? plainMath ? '确认公式' : '确认并翻译'
      : plainMath ? '应用校正' : '校正并翻译';
    return true;
  }

  paper.onclick = () => showTypeset(false);
  typeset.onclick = () => showTypeset(true);
  get('ink-edit').onclick = editInk;
  more.onclick = () => {
    const end = preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 2;
    preview.scrollTop = end ? 0 : preview.scrollTop + Math.max(1, preview.clientHeight - 24);
  };
  preview.addEventListener('scroll', showMore, { passive: true });
  new ResizeObserver(showMore).observe(preview);
  original.addEventListener('load', center);
  new ResizeObserver(center).observe(frame);
  return { render, updateDraft, editing, center, comparing, resetDraft, editInk, toggleZoom, exitZoom };
};
