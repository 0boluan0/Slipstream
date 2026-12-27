'use strict';

// A short, uncertain expression can share a card with the original pixels.
// Do not replace edge warnings, multi-line passages or manual choices.
window.createExpressionCheck = function createExpressionCheck() {
  const get = id => document.getElementById(id);
  const review = get('review'), frame = get('correction-image-frame'), zoom = get('correction-zoom');
  const original = get('correction-image'), preview = get('expression-preview');
  const paper = get('expression-paper'), typeset = get('expression-typeset');
  const math = window.readingMath;
  const detail = window.createInkLens(frame, original);
  const editor = get('source-editor');
  const more = get('ink-more');
  const symbols = window.createInkEditor(text => {
    draft = editor.value = text;
    updateDraft(text);
  }, () => {
    showMore();
    if (handwriting === 'note') arrange();
  });
  let areas = null, handwriting = '', draft = null;
  const editing = () => Boolean(areas || handwriting);
  const comparing = () => review.hasAttribute('data-compare-ink');

  function setZoom(enlarge) {
    detail(!enlarge && comparing());
    frame.classList.toggle('zoomed', enlarge);
    if (!enlarge && handwriting === 'note') arrange();
    zoom.setAttribute('aria-pressed', String(enlarge));
    zoom.textContent = enlarge ? (comparing() ? '回到核对' : '看全') : '放大';
  }

  function exitZoom() {
    if (!comparing() || review.hidden || !frame.classList.contains('zoomed')) return false;
    setZoom(false);
    // A second press can arrive before the next animation frame.
    center();
    zoom.focus({ preventScroll: true });
    return true;
  }

  function toggleZoom() {
    if (!editing()) return false;
    setZoom(!frame.classList.contains('zoomed'));
    center();
    if (comparing() && frame.classList.contains('zoomed')) frame.focus({ preventScroll: true });
    return true;
  }

  function wideFormula() {
    const block = handwriting === 'formula' && preview.querySelector('.math-block');
    return block && block.scrollWidth > block.clientWidth + 3 ? block : null;
  }

  function lastColumn(block) {
    return block.scrollLeft + block.clientWidth >= block.scrollWidth - 2;
  }

  function showMore() {
    if (!comparing() || !preview.clientHeight) return;
    const block = wideFormula();
    more.hidden = !block && preview.scrollHeight <= preview.clientHeight + 2;
    get('ink-guide').hidden = !more.hidden;
    if (more.hidden) return;
    if (block) more.textContent = lastColumn(block) ? '← 回开头' : '向右看 →';
    else {
      const end = preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 2;
      more.textContent = end ? '回到开头 ↑' : '继续向下 ↓';
    }
  }

  // Size a note from the displayed pixels and typeset lines. A single
  // symbol can contain many source characters and still need one line.
  let fitRevision = null;
  const area = get('scroll-area');
  function layoutNote() {
    if (handwriting !== 'note' || !comparing() || !preview.clientWidth || !frame.clientWidth
      || !original.naturalWidth || frame.classList.contains('zoomed')) return;
    const visibleEnd = area.getBoundingClientRect().bottom - area.scrollTop;
    const changing = review.hasAttribute('data-changing-symbol');
    const buttons = (changing ? get('ink-keys') : get('confirm').parentElement).getBoundingClientRect().bottom;
    const available = Math.floor(frame.offsetHeight + preview.offsetHeight + visibleEnd - buttons - 10);
    const ratio = Math.min(1, (frame.clientWidth - 2) / (original.naturalWidth + 22));
    const imageHeight = Math.max(80, Math.min(205, Math.ceil((original.naturalHeight + 12) * ratio) + 7));
    const text = document.createRange();
    text.selectNodeContents(preview);
    const lines = Math.max(74, Math.min(330, Math.ceil(text.getBoundingClientRect().height) + 32));
    const minImage = area.clientHeight < 240 ? 40 : 48;
    const room = Math.max(minImage + 48, available);
    const share = imageHeight / (imageHeight + lines);
    const upper = Math.max(minImage, Math.min(room - 48, Math.round(share * room)));
    review.style.setProperty('--note-image', upper + 'px');
    review.style.setProperty('--note-lines', (room - upper) + 'px');
    if (!changing && fitRevision !== null && document.fonts.status !== 'loading') {
      const height = innerHeight - available + imageHeight + lines;
      window.readingPin.act('fit', { revision: fitRevision, note: true, height });
      fitRevision = null;
    }
  }

  let layoutFrame;
  function arrange() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = null;
      layoutNote();
    });
  }
  new ResizeObserver(arrange).observe(area);
  original.addEventListener('load', arrange);
  document.fonts.addEventListener('loadingdone', arrange);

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
    if (!show) symbols.dismiss(false);
    setZoom(false);
    review.toggleAttribute('data-compare-ink', show);
    detail(show);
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
    preview.querySelector('.katex-display')?.style.removeProperty('font-size');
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

  const compareOptions = {
    ready: ['再认一稿', '用原手写包再读一次同一张图。只在本机运行，保留现在的稿子。'],
    pending: ['对照中 · 停止', '正在本机识别第二稿，随时可以确认当前公式。'],
    failed: ['重试对照', '没有读出另一条完整公式，点此重试。'],
    same: ['两稿相同', '两稿未见差别，仍请对照原图。'],
  };

  function showComparison(state) {
    const button = get('ink-compare');
    const option = compareOptions[state.handwritingComparison];
    const focused = document.activeElement === button;
    button.hidden = !option;
    if (option) {
      button.textContent = option[0];
      button.title = handwriting !== 'note' ? option[1] : ({
        ready: '把同一选区缩小，在本机再认一次。保留当前稿子。', pending: '停止识别，保留原稿。',
        failed: '未能读出第二稿。请重试或手动修改。', same: '没有查出明显差异，仍请对照原图。',
      })[state.handwritingComparison];
      button.dataset.state = state.handwritingComparison;
      button.disabled = state.handwritingComparison === 'same';
    }
    if (!focused) return;
    if (!option && state.handwritingAlternate && !get('ink-versions').hidden) get('ink-second').focus({ preventScroll: true });
    if (state.handwritingComparison === 'same') get('ink-label').focus({ preventScroll: true });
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
      symbols.begin(draft, handwriting);
      fitRevision = handwriting === 'note' && draft !== null && !state.rendererRestored ? state.revision : null;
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
    if (active) symbols.offer(state.handwritingAlternate,
      state.canRecheckFormula && state.handwritingComparison !== 'pending' ? state.revision : null);
    if (handwriting === 'note') arrange();
    showComparison(state);
    return compare;
  }

  function updateDraft(text) {
    if (!editing()) return false;
    window.renderReadingMath(preview, text, { imageMath: true });
    if (comparing()) requestAnimationFrame(showMore);
    if (handwriting === 'note') arrange();
    const broken = math.firstInvalidMathDelimiter(text) || math.firstBareFontCommand(text)
      || preview.querySelector('.math-fallback');
    typeset.textContent = broken ? '检查排版' : '排版';
    typeset.toggleAttribute('data-invalid', Boolean(broken));
    if (comparing()) symbols.show(text, !broken);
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
    const block = wideFormula();
    if (block) {
      block.scrollLeft = lastColumn(block) ? 0 : block.scrollLeft + Math.max(1, block.clientWidth - 27);
      showMore();
      return;
    }
    const end = preview.scrollTop + preview.clientHeight >= preview.scrollHeight - 2;
    preview.scrollTop = end ? 0 : preview.scrollTop + Math.max(1, preview.clientHeight - 24);
  };
  preview.addEventListener('keydown', event => {
    if (!comparing() || event.target !== preview || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || !['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
    const block = wideFormula();
    if (!block) return;
    event.preventDefault();
    block.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.max(1, block.clientWidth - 27);
  });
  preview.addEventListener('scroll', showMore, { capture: true, passive: true });
  new ResizeObserver(showMore).observe(preview);
  original.addEventListener('load', center);
  new ResizeObserver(center).observe(frame);
  return { render, updateDraft, editing, center, comparing, resetDraft, editInk, toggleZoom, exitZoom,
    cancelSymbol: symbols.dismiss, fit: symbols.fit };
};
