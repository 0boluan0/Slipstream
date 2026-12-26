'use strict';

// A short, uncertain expression can share a card with the original pixels.
// Do not replace edge warnings, multi-line passages or manual choices.
window.createExpressionCheck = function createExpressionCheck() {
  const get = id => document.getElementById(id);
  const review = get('review'), frame = get('correction-image-frame'), zoom = get('correction-zoom');
  const original = get('correction-image'), preview = get('expression-preview');
  const paper = get('expression-paper'), typeset = get('expression-typeset');
  const math = window.readingMath;
  let areas = null;

  function center() {
    if (!areas || !frame.clientWidth || !frame.clientHeight
      || original.naturalWidth !== areas.width || original.naturalHeight !== areas.height) return;
    // Use the same image the reader can pan. Keep all margins available
    // even if the detector missed a mark just outside the box.
    const { x, y, w, h } = areas.boxes[0];
    const scale = frame.classList.contains('zoomed') ? 1
      : Math.min(1, frame.clientWidth / (w + 22), frame.clientHeight / (h + 12));
    get('correction-image-content').style.width = Math.ceil(areas.width * scale) + 'px';
    frame.scrollLeft = (x + w / 2) * original.clientWidth / areas.width - frame.clientWidth / 2;
    frame.scrollTop = (y + h / 2) * original.clientHeight / areas.height - frame.clientHeight / 2;
  }

  function showTypeset(show) {
    paper.setAttribute('aria-pressed', String(!show));
    typeset.setAttribute('aria-pressed', String(show));
    preview.hidden = !show;
    frame.hidden = zoom.hidden = show;
    if (!show) requestAnimationFrame(center);
  }

  function render(state, mode, manualSource) {
    const one = state.segments?.length === 1 && state.segments[0];
    const expression = one && state.imageReading && !state.captionOnly && state.formulaStatus === 'uncertain'
      && state.formulaAreas?.boxes.length === 1 && one.source === one.translation && !one.sourceVisible
      && (math.isMathOnly(one.source) || math.bareDisplay(one.source));
    const compare = Boolean(expression && state.phase === 'done' && mode === 'translation'
      && !manualSource.has(one.id) && state.formulaNotice && state.notice?.includes(state.formulaNotice));
    get('scroll-area').toggleAttribute('data-check-display', compare);

    const editing = Boolean(expression && state.phase === 'review' && state.correctionText != null);
    if (editing !== Boolean(areas)) {
      review.toggleAttribute('data-expression', editing);
      get('expression-tabs').hidden = !editing;
      get('source-type').hidden = editing;
      frame.classList.remove('zoomed');
      zoom.setAttribute('aria-pressed', 'false');
      zoom.textContent = '放大';
      get('correction-image-content').style.width = '';
      if (editing) {
        areas = state.formulaAreas;
        get('source-editor').setAttribute('aria-label', '校正公式，使用 LaTeX');
        showTypeset(false);
      } else {
        areas = null;
        get('source-editor').removeAttribute('aria-label');
        showTypeset(false);
        preview.replaceChildren();
        preview.removeAttribute('data-math-source');
      }
    }
    return compare;
  }

  function updateDraft(text) {
    if (!areas) return false;
    window.renderReadingMath(preview, text, { imageMath: true });
    const broken = math.firstInvalidMathDelimiter(text) || math.firstBareFontCommand(text)
      || preview.querySelector('.math-fallback');
    typeset.textContent = broken ? '检查排版' : '排版';
    typeset.toggleAttribute('data-invalid', Boolean(broken));
    get('confirm').textContent = math.isMathOnly(text) || math.bareDisplay(text) ? '应用校正' : '校正并翻译';
    return true;
  }

  paper.onclick = () => showTypeset(false);
  typeset.onclick = () => showTypeset(true);
  original.addEventListener('load', center);
  new ResizeObserver(center).observe(frame);
  return { render, updateDraft, editing: () => Boolean(areas), center };
};
