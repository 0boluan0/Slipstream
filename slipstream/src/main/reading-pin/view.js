'use strict';

const byId = (id) => document.getElementById(id);
let state = null;
let previousPhase = '';
let mode = 'translation';
let fontSize = 16;
let selected = null;
const renderWindowControls = window.createReadingWindowControls(act);
const questions = window.createReadingQuestions(requestLookup);
const limits = window.createReadingLimitView();
const formulaViewer = window.createFormulaViewer(scheduleReadingFit);
const progress = window.createReadingProgress();
const expressionCheck = window.createExpressionCheck();
let lookupOrigin = null;
let lookupScrollOrigin = null;
let lookupRequest = 0;
let lookupReveal = null;
let modeBeforeLocate;
let comparisonPosition = null;
const comparison = window.createReadingComparison(window.markReadingRange);
let lastFit = '';
let fitFrame = 0;
let copyTimer;
const scrollPositions = { translation: 0, parallel: 0, image: 0 };
const sourceOpen = new Set();
const segmentNodes = new Map();
const lookupMarker = window.createLookupMarker(byId('scroll-area'));
let focusedFormulaRegion = null;

function centerSourceRegion() {
  if (!focusedFormulaRegion) return;
  const frame = byId('correction-image-frame'), image = byId('correction-image');
  if (!image.naturalWidth) { image.addEventListener('load', centerSourceRegion, { once: true }); return; }
  const region = focusedFormulaRegion;
  const content = byId('correction-image-content');
  content.style.width = frame.classList.contains('zoomed')
    ? `${Math.min(image.naturalWidth, Math.max(frame.clientWidth,
      frame.clientWidth * .9 / Math.max(region.w, .02)))}px` : '';
  frame.scrollLeft = Math.max(0, (region.x + region.w / 2) * image.clientWidth - frame.clientWidth / 2);
  frame.scrollTop = Math.max(0, (region.y + region.h / 2) * image.clientHeight - frame.clientHeight / 2);
}

function focusSourceRegion(region) {
  const marker = byId('formula-source-marker');
  const valid = region && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(region[key])
    && region[key] >= 0 && region[key] <= 1);
  focusedFormulaRegion = valid ? region : null;
  marker.hidden = !valid;
  byId('correction-image-frame').classList.toggle('formula-focused', Boolean(valid));
  if (!valid) { byId('correction-image-content').style.width = ''; return; }
  marker.style.left = `${region.x * 100}%`;
  marker.style.top = `${region.y * 100}%`;
  marker.style.width = `${region.w * 100}%`;
  marker.style.height = `${region.h * 100}%`;
  byId('correction-image-frame').classList.add('zoomed');
  byId('correction-zoom').setAttribute('aria-pressed', 'true');
  byId('correction-zoom').textContent = '适应宽度';
  requestAnimationFrame(centerSourceRegion);
}

function scrollEditorToSource(editor, text, start) {
  const style = getComputedStyle(editor);
  const ruler = document.createElement('div');
  Object.assign(ruler.style, { position: 'absolute', visibility: 'hidden', pointerEvents: 'none',
    width: `${editor.clientWidth}px`, boxSizing: 'border-box', padding: style.padding,
    font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  ruler.append(document.createTextNode(text.slice(0, start)));
  const caret = document.createElement('span');
  caret.textContent = '\u200b';
  ruler.append(caret);
  document.body.append(ruler);
  const top = caret.offsetTop;
  ruler.remove();
  editor.scrollTop = Math.max(0, top - editor.clientHeight / 3);
}

function linkedFormulaSources(text, ranges) {
  const linked = new Map();
  if (!state?.sourceText) return linked;
  const original = window.readingMath.mathRanges(state.sourceText);
  if (text !== state.sourceText && original.length !== ranges.length) return linked;
  const originalCounts = new Map(), currentCounts = new Map();
  const key = (range) => `${range.display}:${range.tex}`;
  for (const range of original) originalCounts.set(key(range), (originalCounts.get(key(range)) || 0) + 1);
  for (const range of ranges) currentCounts.set(key(range), (currentCounts.get(key(range)) || 0) + 1);
  const uncertain = new Set(state.formulaUncertainStarts || []);
  for (let index = 0; index < ranges.length; index++) {
    const before = original[index], after = ranges[index];
    if (!before || key(before) !== key(after)
      || (text !== state.sourceText && (originalCounts.get(key(before)) !== 1
        || currentCounts.get(key(after)) !== 1))) continue;
    linked.set(after.start, { region: state.formulaRegions?.find((item) => item.start === before.start),
      needsReview: uncertain.has(before.start) });
  }
  return linked;
}

function renderSourcePreview() {
  const text = byId('source-editor').value;
  if (expressionCheck.updateDraft(text)) return;
  window.renderReadingMath(byId('source-preview'), text);
  const ranges = window.readingMath.mathRanges(text);
  const invalidDelimiter = window.readingMath.firstInvalidMathDelimiter(text);
  const bareFontCommand = window.readingMath.firstBareFontCommand(text);
  const unrenderable = byId('source-preview').querySelector('.math-fallback');
  const linked = linkedFormulaSources(text, ranges);
  const canLocate = [...linked.values()].some((item) => item.region);
  if (state?.formulaNotice) byId('formula-notice').textContent = text === state.sourceText
    ? state.formulaNotice : state.formulaNotice.replace('，已在公式预览标出', '');
  const hint = byId('formula-edit-hint');
  hint.hidden = !ranges.length && !invalidDelimiter;
  hint.textContent = invalidDelimiter ? `公式标记“${invalidDelimiter}”未正确闭合或内容为空，请在下方校正。`
    : bareFontCommand ? `公式里的“${bareFontCommand}”缺少反斜杠，请对照截图校正。`
      : unrenderable ? '有公式无法排版，已显示 LaTeX 原文。请点击该处并对照截图校正。'
        : canLocate ? `${text === state.sourceText ? '点击公式' : '未改动的公式'}可定位原始截图并校正；长公式可在公式上左右滚动。`
          : '点击有误的公式可定位校正；长公式可在公式上左右滚动，查看完整内容。';
  const nodes = byId('source-preview').querySelectorAll(':scope > [data-source-start]');
  nodes.forEach((node, index) => {
    const range = ranges[index];
    const match = linked.get(range.start);
    const needsReview = Boolean(match?.needsReview);
    const region = match?.region || null;
    node.classList.toggle('math-needs-review', needsReview);
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.setAttribute('aria-label', `${needsReview ? '需核对并校正' : '校正'}公式：${range.tex}`);
    node.title = needsReview ? '这处公式识别不够确定。点击并对照原图核对。' : '点击校正这一处公式';
    node.onclick = () => {
      const editor = byId('source-editor');
      byId('source-correction').open = true;
      byId('formula-preview').open = false;
      const delimiter = (range.end - range.start - range.tex.length) / 2;
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(range.start + delimiter, range.end - delimiter);
      scrollEditorToSource(editor, text, range.start);
      byId('source-correction').scrollIntoView({ block: 'start' });
      focusSourceRegion(region);
    };
    node.onkeydown = (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); node.click(); }
    };
  });
}

async function act(action, payload) {
  try {
    const result = await window.readingPin.act(action, payload);
    if (result?.state) render(result.state);
    return result;
  } catch {
    byId('notice').hidden = false;
    byId('notice').textContent = '操作暂时没有完成，请重试或关闭这张卡片。';
    return false;
  }
}

function setMode(next, focus = false) {
  modeBeforeLocate = null;
  if (!byId('clarify-source').hidden) compareClarification(false);
  scrollPositions[mode] = byId('scroll-area').scrollTop;
  mode = next;
  byId('selection-bar').hidden = true;
  document.querySelectorAll('[role="tab"]').forEach((button) => {
    const active = button.dataset.mode === mode;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    if (active && focus) button.focus();
  });
  if (state) render(state);
  byId('scroll-area').scrollTop = scrollPositions[mode];
}

function imageMath(segment) {
  return Boolean(state.imageReading && segment && !segment.code && window.readingMath.needsMathReview(segment.source));
}

// A single short answer fits above its actions. Long sources, large type
// and narrow cards need actions near the top. Reorder only in CSS so a
// live source selection and the keyboard focus survive layout changes.
new ResizeObserver(([entry]) => {
  const height = entry.contentRect.height;
  if (height) entry.target.toggleAttribute('data-brief', height <= 158);
}).observe(byId('translation'));

function createSegment(segment) {
  const section = document.createElement('section');
  section.className = 'segment';
  section.dataset.id = segment.id;
  const tools = document.createElement('div');
  tools.className = 'segment-tools';
  const activity = document.createElement('span');
  activity.className = 'segment-activity';
  const number = document.createElement('span');
  number.textContent = String(segment.id + 1).padStart(2, '0');
  const toggle = document.createElement('button');
  toggle.className = 'source-toggle';
  toggle.textContent = '看原文';
  toggle.setAttribute('aria-label', `查看第 ${segment.id + 1} 段英文原文`);
  toggle.onclick = () => {
    if (sourceOpen.has(segment.id)) sourceOpen.delete(segment.id);
    else sourceOpen.add(segment.id);
    render(state);
  };
  const context = document.createElement('button');
  context.className = 'select-context';
  context.textContent = '连句子一起框';
  context.title = '重新框选包含这个词的句子，按 Esc 保留当前卡片';
  context.onclick = () => act('retake');
  const clarify = document.createElement('button');
  const correct = document.createElement('button');
  correct.className = 'correct-expression';
  correct.textContent = '校正公式';
  correct.onclick = () => byId('edit-source').click();
  clarify.className = 'clarify-paragraph';
  clarify.onclick = () => {
    if (!section.hasAttribute('data-entry')) return requestLookup({ target: 'paragraph', segmentId: segment.id });
    if (clarify.getAttribute('aria-pressed') === 'true') return dismissLookup();
    return requestLookup({ segmentId: segment.id, start: 0, end: segment.source.length });
  };
  const ask = document.createElement('button');
  ask.className = 'ask-paragraph';
  ask.textContent = '直接问';
  ask.onclick = () => requestLookup({ target: 'paragraph', segmentId: segment.id, compose: true });
  tools.append(number, toggle, correct, context, clarify, ask);
  const source = document.createElement('p');
  source.className = 'source-paragraph';
  source.lang = 'en';
  source.dataset.segmentId = segment.id;
  window.renderReadingMath(source, segment.source, { imageMath: imageMath(segment), annotation: state.formulaAreas?.annotation });
  const translation = document.createElement('p');
  translation.className = 'translation-paragraph';
  translation.dataset.segmentId = segment.id;
  const times = document.createElement('p');
  times.className = 'source-times';
  times.title = '原文中的时刻，按 24 小时制显示，不换算时区';
  const scopeNotice = document.createElement('p');
  scopeNotice.className = 'scope-notice';
  scopeNotice.setAttribute('role', 'note');
  const boundaryNotice = scopeNotice.cloneNode();
  boundaryNotice.className = 'boundary-notice';
  boundaryNotice.hidden = true;
  const math = window.createReadingMathControls([source, translation], `第 ${segment.id + 1} 段`);
  const terms = document.createElement('div');
  terms.className = 'term-list';
  const termsNotice = document.createElement('p');
  termsNotice.className = 'muted terms-notice';
  const referenceHits = document.createElement('div');
  referenceHits.className = 'reference-hit-list';
  const check = !segment.code && !state.captionOnly && window.readingCaseView?.create(segment.source, Boolean(state.image));
  // Build the original once. Replacing its text nodes on completion would
  // discard a selection made while the translation was still streaming.
  const sentenceNote = !segment.code && !state.captionOnly && state.formulaStatus !== 'uncertain'
    && window.annotateReadingSentence?.(source, Boolean(state.image));
  section.append(tools, source, translation, boundaryNotice, times, scopeNotice, math.bar);
  if (sentenceNote) source.after(sentenceNote);
  const condition = sentenceNote && sentenceNote.querySelector('.condition-check');
  if (condition) condition.addEventListener('toggle', () => {
    if (condition.open && state.phase === 'translating' && !state.image) sourceOpen.add(segment.id);
    scheduleReadingFit();
  });
  number.after(activity);
  const direction = window.readingConditions.create(condition, segment.id, () => {
    sourceOpen.add(segment.id);
    render(state);
  });
  if (direction) toggle.after(direction);
  if (check) section.append(check.panel);
  section.append(terms, termsNotice, referenceHits);
  byId('translation').append(section);
  const node = { section, check, tools, number, activity, source, sentenceNote, condition, direction, translation, boundaryNotice, times, correct,
    scopeNotice, math, toggle, context, clarify, ask, terms, termsNotice, referenceHits, hitsKey: '', termsKey: '', sourceValue: segment.source };
  segmentNodes.set(segment.id, node);
  return node;
}

function compareClarification(open, assume) {
  const segment = open && state.lookup?.kind === 'clarification'
    && state.segments.find(item => item.id === state.lookup.segmentId);
  const node = segment && segmentNodes.get(segment.id);
  const source = byId('clarify-source');
  if (!open && !source.hidden) {
    const origin = segmentNodes.get(Number(source.dataset.segmentId));
    if (origin && origin.sourceValue === source.dataset.mathSource) {
      window.readingConditions.remember(origin.condition, source.dataset.assume);
    }
  }
  comparison.show(segment, {
    range: state.lookup?.originalRange, translationRange: state.lookup?.translationRange,
    imageMath: imageMath(segment), image: Boolean(state.image),
    hasNotes: Boolean(node?.sentenceNote),
    assume: assume === undefined && node?.condition?.open && !node.source.hidden
      ? node.source.dataset.assume : assume,
    answered: state.lookupStatus === 'done',
  });
  showReadingStatus();
}

function requestLookup(selection) {
  if (!questions.begin(selection)) {
    byId('selection-bar').hidden = true;
    return;
  }
  lookupRequest += 1;
  if (selection.fromComparison !== undefined) {
    // On a short card the comparison, answer and page can scroll separately.
    comparisonPosition = comparison.bookmark(selection.target === 'translation');
  }
  if (selection.fromComparison === undefined && !byId('lookup-panel').contains(document.activeElement)) {
    lookupOrigin = document.activeElement;
    lookupScrollOrigin = { x: window.scrollX, y: window.scrollY,
      left: byId('scroll-area').scrollLeft, top: byId('scroll-area').scrollTop };
  }
  const segment = state?.segments?.find(item => item.id === selection.segmentId);
  const source = selection.target === 'translation' ? segment.translation : segment.source;
  const quote = selection.target === 'paragraph' ? '' : selection.referenceSymbol ?? source.slice(selection.start, selection.end);
  lookupReveal = { request: lookupRequest, quote, fromPage: selection.fromComparison === undefined, scheduled: false };
  compareClarification(false);
  byId('lookup-body').scrollTop = byId('lookup-panel').scrollTop = 0;
  byId('lookup-evidence').open = false;
  byId('selection-bar').hidden = true;
  return act('lookup', { ...selection, revision: state?.revision });
}

async function dismissLookup() {
  lookupReveal = null;
  const request = lookupRequest, origin = lookupOrigin, position = lookupScrollOrigin;
  if (!await act('dismiss-lookup')) return;
  if (modeBeforeLocate && request === lookupRequest) setMode(modeBeforeLocate);
  // Hiding the explanation can shrink either scroll container. Restore after
  // layout, but never let this dismissal move a newer lookup back to its origin.
  await new Promise(requestAnimationFrame);
  if (request !== lookupRequest || !byId('lookup-panel').hidden) return;
  if (position) {
    byId('scroll-area').scrollTo(position.left, position.top);
    window.scrollTo(position.x, position.y);
  }
  if (origin?.isConnected && origin.getClientRects().length) origin.focus({ preventScroll: true });
}

async function returnToComparison() {
  if (!state?.canReturnToComparison) return;
  const request = ++lookupRequest;
  const position = comparisonPosition;
  lookupReveal = null;
  const restored = await act('return-comparison', { revision: state.revision, lookupSequence: state.lookupSequence });
  if (!restored?.state?.returnedComparison || request !== lookupRequest) return;
  compareClarification(true, position?.assume || null);
  const focus = position?.resume() || byId('clarify-source');
  focus.focus({ preventScroll: true });
}

function asEntry(segments) {
  return window.readingEntry.onCard(state, segments);
}

function entryLayout(node) {
  const compact = node.sourceValue.length <= 12 && fontSize <= 18;
  node.section.dataset.entry = compact ? 'side' : 'above';
}

function renderSegments(segments, { waitingForText, compareFormula }) {
  const entry = !compareFormula && mode === 'translation' && asEntry(segments);
  for (const [id, node] of segmentNodes) {
    if (!segments.some((segment) => segment.id === id && segment.source === node.sourceValue)) {
      node.section.remove();
      segmentNodes.delete(id);
      sourceOpen.delete(id);
    }
  }
  for (const segment of segments) {
    const node = segmentNodes.get(segment.id) || createSegment(segment);
    node.section.dataset.status = segment.status;
    node.section.dataset.code = segment.code ? 'true' : 'false';
    // A source kept readable after a failed translation stays open.
    const sourceFirst = progress.waitingForSource(state, segment);
    node.activity.hidden = !sourceFirst || waitingForText;
    if (!node.activity.hidden) node.activity.textContent = segment.status === 'pending' ? '等待翻译' : '翻译中';
    if (entry) entryLayout(node);
    else node.section.removeAttribute('data-entry');
    node.context.hidden = !entry || !state.image || state.importedImage || state.serviceText || state.phase !== 'done';
    node.source.hidden = !entry && !sourceFirst && mode !== 'parallel' && !sourceOpen.has(segment.id) && !segment.sourceVisible;
    if (node.sentenceNote) node.sentenceNote.hidden = node.source.hidden;
    if (selected?.segmentId === segment.id && !byId('selection-bar').hidden) {
      byId('ask-selection').hidden = !state.explainSupported || segment.status !== 'done';
    }
    node.correct.hidden = !compareFormula || !state.canEditSource;
    node.toggle.hidden = entry || sourceFirst || compareFormula || mode === 'parallel' || Boolean(segment.sourceVisible);
    if (node.direction) node.direction.hidden = !node.source.hidden;
    // A paragraph number only helps when the card holds more than one.
    node.number.hidden = waitingForText || segments.length < 2;
    const explainLabel = entry ? '讲解词义' : state.captionOnly ? '讲解图注' : compareFormula ? '讲解公式' : '讲解这段';
    if (node.clarify.textContent !== explainLabel) {
      node.clarify.textContent = explainLabel;
      node.clarify.setAttribute('aria-label', entry || state.captionOnly || compareFormula ? explainLabel : `讲解这段，第 ${segment.id + 1} 段`);
    }
    node.clarify.hidden = !state.explainSupported || segment.status !== 'done' || !segment.translation;
    node.ask.hidden = node.clarify.hidden;
    node.ask.setAttribute('aria-label', entry ? '直接问这个词或短语' : state.captionOnly ? '直接问这段图注'
      : compareFormula ? '直接问这条公式' : `直接问第 ${segment.id + 1} 段`);
    const active = state.lookup?.segmentId === segment.id && (state.lookup.kind === 'clarification'
      ? !state.lookup.quote : entry && state.lookup.quote === segment.source);
    const asking = state.lookupStatus === 'composing' || Boolean(state.lookup?.question);
    node.clarify.setAttribute('aria-pressed', String(active && !asking));
    node.ask.setAttribute('aria-pressed', String(active && asking));
    if (node.check) node.check.panel.hidden = segment.status !== 'done';
    node.tools.hidden = node.context.hidden && node.number.hidden && node.toggle.hidden && node.clarify.hidden && node.correct.hidden;
    const noRecommendedTerms = segment.status === 'done' && segment.termsStatus === 'ready' && !segment.terms?.length;
    node.toggle.textContent = node.source.hidden ? '看原文' : '收起原文';
    node.toggle.title = !node.source.hidden ? '收起原文'
      : node.sentenceNote ? '看原文和句式' : noRecommendedTerms ? '看原文，划选英文查词' : '看原文';
    node.toggle.setAttribute('aria-label', `${node.toggle.title}，第 ${segment.id + 1} 段`);
    node.toggle.setAttribute('aria-expanded', String(!node.source.hidden));
    const value = segment.status === 'done' ? segment.translation
      : segment.status === 'error' ? segment.error
        : segment.status === 'translating' ? segment.preview || '正在翻译这一段…' : '等待翻译…';
    node.section.toggleAttribute('data-preview', Boolean(segment.preview));
    node.translation.hidden = sourceFirst;
    node.translation.setAttribute('aria-busy', String(segment.status === 'translating'));
    window.renderReadingMath(node.translation, value, { append: Boolean(segment.preview), imageMath: imageMath(segment),
      annotation: segment.status === 'done' ? state.formulaAreas?.annotation : undefined });
    const answer = state.lookupStatus === 'done' && state.lookup?.formulaFact && state.lookup?.formulaPart
      && state.lookup.sourceQuote === value ? { sequence: state.lookupSequence, label: state.lookup.formulaPart } : null;
    window.updateFormulaParts(node, segments.length === 1 && segment.status === 'done' && state.phase === 'done'
      && segment.source === value && !node.check && !segment.code && !segment.sourceVisible
      && !state.captionOnly && state.formulaStatus !== 'uncertain' && window.readingMath.isMathOnly(value), answer);
    limits.checkTranslation(node, state, segment);
    node.times.hidden = segment.status !== 'done' || !segment.times?.length;
    if (!node.times.hidden && node.timesFor !== segment.translation) {
      node.timesFor = segment.translation;
      node.times.replaceChildren('原文时间');
      for (const { source, clock } of segment.times) {
        const pair = document.createElement('span');
        pair.textContent = source + (clock ? ' → ' + clock : ' · 请核实正午或午夜');
        node.times.append(pair);
      }
    }
    node.scopeNotice.hidden = !segment.scopeNotice || segment.status !== 'done';
    node.scopeNotice.textContent = segment.scopeNotice || '';
    const visibleTerms = segment.terms || [];
    const termsKey = JSON.stringify(visibleTerms);
    if (node.termsKey !== termsKey) {
      node.termsKey = termsKey;
      node.terms.replaceChildren();
      if (visibleTerms.length) {
        const label = document.createElement('span');
        label.textContent = '术语';
        node.terms.append(label);
        for (const term of visibleTerms) {
          const button = document.createElement('button');
          button.className = 'term-chip';
          button.dataset.quote = term.quote;
          button.dataset.start = String(term.start);
          button.setAttribute('aria-label', `解释 ${term.label} · ${term.quote}`);
          button.title = term.quote;
          const labelText = document.createElement('span');
          window.renderReadingMath(labelText, term.label);
          const english = document.createElement('span');
          english.className = 'term-english';
          english.lang = 'en';
          english.textContent = term.quote;
          button.append(labelText, english);
          button.onclick = () => requestLookup({ segmentId: segment.id, start: term.start, end: term.end });
          node.terms.append(button);
        }
      }
    }
    node.terms.hidden = !visibleTerms.length;
    const streaming = segment.status === 'translating' && Boolean(segment.preview) && segments.length > 1;
    node.termsNotice.hidden = !streaming && segment.termsStatus !== 'unavailable';
    node.termsNotice.textContent = streaming ? '正在继续生成…'
      : segment.termsStatus === 'unavailable' ? '术语推荐暂未完成，可展开原文选词查询。' : '';
    node.terms.querySelectorAll('button').forEach((button) => {
      button.setAttribute('aria-pressed', String(state.lookup?.kind !== 'clarification'
        && state.lookup?.segmentId === segment.id && state.lookup.quote === button.dataset.quote
        && state.lookup.originalRange?.start === Number(button.dataset.start)));
    });
    const hitsKey = JSON.stringify(segment.referenceHits || []);
    if (node.hitsKey !== hitsKey) {
      node.hitsKey = hitsKey;
      node.referenceHits.replaceChildren();
      if (segment.referenceHits?.length) {
        const label = document.createElement('span');
        label.textContent = '本文';
        node.referenceHits.append(label);
        for (const hit of segment.referenceHits) {
          const button = document.createElement('button');
          button.setAttribute('aria-label', `查本文定义：${hit.symbol}`);
          window.renderReadingMath(button, window.readingReferences.symbolText(hit.symbol));
          button.onclick = () => requestLookup({ segmentId: segment.id, start: hit.start, end: hit.end, referenceSymbol: hit.symbol });
          node.referenceHits.append(button);
        }
      }
    }
    node.referenceHits.hidden = !segment.referenceHits?.length;
  }
}

function refreshMathCues() {
  for (const node of segmentNodes.values()) {
    if (node.parts) window.fitReadingFormula(node.partsFor, fontSize);
    node.math.refresh();
  }
}

let measuredEntry;
function scheduleEntryFit() {
  const { revision, lookupSequence } = state;
  const inText = !byId('lookup-panel').hasAttribute('data-entry');
  if (measuredEntry === lookupSequence || state.collapsed || mode === 'image') return;
  if (inText && (state.lookup?.kind !== 'concept' || state.lookup.basis !== 'contextual'
    || !state.lookup.quote || state.lookup.quote.length > 30 || state.lookup.reference || state.lookup.localCard)) return;
  measuredEntry = lookupSequence;
  requestAnimationFrame(() => {
    const panel = byId('lookup-panel'), area = byId('scroll-area');
    if (revision !== state.revision || lookupSequence !== state.lookupSequence
      || state.lookupStatus !== 'done' || state.collapsed || mode === 'image' || panel.hidden) return;
    const overflow = panel.scrollHeight - panel.clientHeight + area.scrollHeight - area.clientHeight;
    // The compact toolbar and paragraph regain their padding as the card grows.
    if (overflow > (inText ? 2 : 0)) act('fit', {
      entry: true, inText, revision, lookupSequence, height: innerHeight + overflow + (inText ? 4 : 32),
    });
  });
}

function scheduleReadingFit() {
  if (fitFrame || !state || state.phase !== 'done' || mode === 'image' || state.lookup || state.collapsed) return;
  fitFrame = requestAnimationFrame(fitReading);
}

function fitReading() {
  fitFrame = 0;
  if (state.phase !== 'done' || mode === 'image' || state.lookup || state.lookupNotice || state.collapsed) return;
  // Refitting is tied to a deliberate view change. Streaming, copying and
  // late suggestions must not keep moving a window underneath the reader.
  const expanded = [...segmentNodes].filter(([, node]) => !node.source.hidden && node.condition?.open).map(([id]) => id);
  const layout = JSON.stringify([state.revision, mode, fontSize, [...sourceOpen], expanded, formulaViewer.height()]);
  if (lastFit === layout) return;
  lastFit = layout;
  // Include the visible controls, notices and inset, even when they wrap.
  // scrollHeight alone can never shrink an empty panel.
  const area = byId('scroll-area');
  const end = byId('reading-content').getBoundingClientRect().bottom;
  const content = end - area.getBoundingClientRect().top + area.scrollTop + parseFloat(getComputedStyle(area).paddingBottom);
  // At short heights the entire document can scroll. Measure the complete
  // frame when expanding again, including controls below the first screen.
  const frame = Math.max(window.innerHeight, document.body.offsetHeight) - area.clientHeight;
  act('fit', { revision: state.revision, height: Math.ceil(frame + content) });
}

function showReadingStatus() {
  if (copyTimer || !state) return;
  const comparing = state.lookup?.kind === 'clarification' && !byId('clarify-source').hidden;
  comparison.allowPaging(comparing && state.lookupStatus === 'done' && state.phase === 'done'
    && !state.captionOnly && !(state.imageReading && state.formulaStatus === 'uncertain'));
  if (!byId('loading').hidden) {
    byId('status').textContent = state.image && !state.formulaAreas ? '点图放大 · Esc 关闭' : '按 Esc 关闭';
    return;
  }
  const segments = state.segments || [];
  const single = segments.length === 1;
  const completed = segments.filter((segment) => segment.status === 'done').length;
  const translating = segments[0]?.preview ? '正在生成译文…' : '正在翻译…';
  const labels = {
    ocr: '正在本机识别…',
    waiting: '准备翻译…',
    translating: state.imageReading && !segments.length ? '正在翻译已识别文字…'
      : single ? translating : `已完成 ${completed} / ${segments.length} 段`,
    explaining: '正在解释…',
    review: '等待核对',
    done: single ? '已完成' : `${segments.length} 段 · 已完成`,
    partial: single ? '译文未完成，可重试' : '部分段落待重试',
    error: '需要处理',
    stopped: '已停止',
  };
  if (state.explainSupported && segments.length && !state.lookup && mode !== 'image') {
    labels.done = mode === 'translation' && !sourceOpen.size
      ? '选中译文可追问' : `按住 ${window.readingPin.wordModifier || 'Alt'} 点英文查词`;
  }
  if (!state.lookup && mode === 'translation' && asEntry(segments)) labels.done = '通用释义 · 未含原句';
  if (comparing) {
    labels.done = '划选原文可查词或提问';
  }
  if (state.handwritingDraft) labels.review = '手写识别 · 待核对';
  if (standaloneFormula() && !state.lookup) labels.done = state.image ? '公式 · 可对照截图' : '原式';
  if (handwrittenFormula() && !state.lookup) labels.done = '已确认手写公式';
  if (state.lookup?.kind === 'clarification' && (handwrittenFormula() || standaloneFormula())) {
    if (state.lookupStatus === 'composing') labels.done = '回车提问';
    if (state.lookupStatus === 'loading') labels.done = '正在读公式…';
    if (state.lookupStatus === 'done') labels.done = '可接着问';
    if (state.lookupStatus === 'error') labels.done = '可换个问法';
  }
  if (state.imageReading && state.formulaStatus === 'uncertain') labels.done = '请对照截图核对';
  if (state.captionOnly) {
    labels.done = '仅依据图注 · 可对照截图';
    labels.translating = '正在翻译图注…';
  }
  byId('status').textContent = state.phase === 'recognizing'
    ? state.formulaAreas ? '正在核对公式和文字…' : state.imageReading ? '正在读这张截图…' : '正在转写公式…' : labels[state.phase] || '';
}

function handwrittenFormula() {
  return state?.handwriting === 'formula' && state.phase === 'done';
}

// Avoid two identical displays and language-specific prompts. Never drop
// a comparison the reader has opened, a warning, or any accompanying prose.
function standaloneFormula() {
  if (state?.phase !== 'done' || mode === 'parallel' || state.segments?.length !== 1
    || state.formulaStatus === 'uncertain' || state.captionOnly || state.formulaAreas?.annotation) return false;
  const item = state.segments[0];
  if (item.status !== 'done' || item.code || !item.source || item.source !== item.translation
    || item.sourceVisible || sourceOpen.has(item.id) || item.terms?.length || item.source.length > 512) return false;
  const ranges = window.readingMath.mathRanges(item.source);
  return ranges.length === 1 && ranges[0].display && !item.source.slice(0, ranges[0].start).trim()
    && !item.source.slice(ranges[0].end).trim();
}

// While inspecting the pixels, use only the control attached to the image.
function cropButton(uncertainImage) {
  if (mode === 'image') return 'original-crop';
  if (state.handwritingDraft && state.phase === 'review') return 'ink-crop';
  if (state.canStopForCrop) return 'stop-crop';
  if (state.phase !== 'done') return 'retry-crop';
  if (state.captionOnly) return 'figure-crop';
  return uncertainImage ? 'notice-crop' : null;
}

function render(next) {
  if (next.viewSequence < state?.viewSequence) return;
  if (next.rendererRestored) byId('restored').hidden = false;
  questions.render(next, state);
  const previousLookup = state?.lookup;
  const saveFailed = state?.saveStatus === 'saving' && state.lookupSequence === next.lookupSequence
    && ['deferred', 'inaccessible', 'error'].includes(next.saveStatus);
  if (state?.revision !== next.revision) {
    modeBeforeLocate = null;
    selected = null;
    byId('selection-bar').hidden = true;
  }
  if (!next.canReturnToComparison) comparisonPosition = null;
  if (selected?.fromComparison !== undefined && selected.fromComparison !== next.lookupSequence) {
    selected = null;
    byId('selection-bar').hidden = true;
  }
  state = next;
  const segments = state.segments || [];
  const working = ['ocr', 'waiting', 'translating', 'explaining', 'recognizing'].includes(state.phase);
  // Paragraph counts only help once a card holds more than one paragraph.
  const single = segments.length === 1;
  const waitingForText = progress.render(state, mode, working);
  showReadingStatus();
  renderWindowControls(state);
  const uncertainImage = state.imageReading && state.formulaStatus === 'uncertain' && state.phase === 'done';
  const compareFormula = expressionCheck.render(state, mode, sourceOpen);
  byId('notice').hidden = !state.notice;
  byId('notice').textContent = compareFormula && state.notice === '有地方没看清。' + state.formulaNotice
    ? state.formulaNotice : state.notice || '';
  const showOriginal = state.imageReading && state.image && mode !== 'image' && ['error', 'stopped'].includes(state.phase);
  byId('notice-image').hidden = compareFormula || mode === 'image' || (!uncertainImage && !showOriginal);
  byId('notice-crop').textContent = compareFormula ? '重选' : '在原图重选';
  const canCrop = state.imageReading && state.image && (['done', 'partial', 'error', 'stopped'].includes(state.phase)
    || (state.handwritingDraft && state.phase === 'review'));
  const cropAt = cropButton(uncertainImage);
  for (const action of document.querySelectorAll('[data-crop-open]')) {
    const stop = state.canStopForCrop && ['stop-crop', 'original-crop'].includes(action.id);
    action.hidden = action.id !== cropAt || (!canCrop && !stop);
    if (action.id === 'original-crop') action.textContent = stop ? '停止并重选' : '在原图重选';
    action.dataset.stop = String(Boolean(stop));
    action.dataset.revision = state.revision;
  }
  byId('notice-retake').hidden = !uncertainImage || compareFormula;
  byId('notice-retake').disabled = working;
  byId('notice-detail').hidden = !uncertainImage || !state.formulaNotice || state.notice?.includes(state.formulaNotice);
  if (byId('notice-issues').textContent !== (state.formulaNotice || '')) {
    byId('notice-detail').open = false;
    byId('notice-issues').textContent = state.formulaNotice || '';
  }
  byId('notice-retake').textContent = byId('retake').textContent = state.importedImage ? '回首页换图' : '重新框选';
  byId('review-retake').textContent = state.importedImage ? '回首页换图' : '重新框完整这一段';
  const originalDestination = state.imageSent && !state.imageReading
    ? `${(state.destination || '').replace('截图留在本机。', '')}本次已请求将截图发送到 DeepSeek 识别公式。`
    : state.destination || '截图文字识别在本机完成';
  byId('destination').textContent = state.lookupDestination
    ? `本卡原处理位置：${originalDestination}\n${state.lookupDestination}` : originalDestination;
  byId('review').hidden = state.phase !== 'review' || mode === 'image';
  byId('review-retake').hidden = !state.imageReading;
  byId('confirm').classList.toggle('primary', !state.imageReading || expressionCheck.editing());
  if (!expressionCheck.editing()) byId('confirm').textContent = '确认并翻译';
  const serviceText = Boolean(state.serviceText);
  byId('review').classList.toggle('service-text', serviceText);
  byId('review-image').hidden = !state.image;
  byId('retake').hidden = serviceText;
  byId('selection-destination').hidden = !serviceText;
  if (serviceText) {
    byId('selection-destination').textContent = `确认后，${state.destination}`;
    byId('selection-cancel').hidden = state.correctionText != null;
    byId('source-correction').querySelector('summary').textContent = '所选文字 · 可修改';
    byId('source-correction').querySelector('label').textContent = '从其他应用选中的文字';
    byId('confirm').textContent = '确认并阅读';
    byId('confirm-edits').hidden = true;
    if (byId('review').lastElementChild !== byId('confirm').parentElement) {
      byId('review').append(byId('confirm').parentElement);
    }
  }
  byId('review-title').textContent = serviceText ? '核对所选文字与处理方式'
    : state.correctionText !== null && state.correctionText !== undefined ? '校正识别文字' : state.imageReading ? '这一处没看清' : '核对识别文字';
  byId('review-cancel').hidden = state.correctionText === null || state.correctionText === undefined;
  const ink = handwrittenFormula();
  const asFormula = ink || standaloneFormula();
  const inkPreview = byId('ink-original');
  const showPixels = asFormula && state.image && (ink || !state.formulaAreas?.boxes?.length);
  inkPreview.hidden = !showPixels || Boolean(state.lookupNotice || (state.lookup && state.lookup.kind !== 'clarification'));
  const inkImage = inkPreview.querySelector('img');
  if (!showPixels) inkImage.removeAttribute('src');
  else {
    inkPreview.setAttribute('aria-label', ink ? '回看手写原图' : '回看公式原图');
    inkPreview.querySelector('span').textContent = ink ? '手写原图' : '公式原图';
    inkImage.alt = ink ? '当前公式的手写原稿' : '当前公式的截图';
    if (inkImage.getAttribute('src') !== state.image) inkImage.src = state.image;
  }
  byId('tab-translation').textContent = state.phase === 'review' ? '核对' : asFormula ? '公式' : '译文';
  byId('tab-translation').setAttribute('aria-controls', state.phase === 'review' ? 'review' : 'reading-content');
  byId('tab-parallel').hidden = Boolean(state.handwritingDraft || asFormula);
  byId('tab-image').hidden = !state.image;
  if (state.phase === 'review' && previousPhase !== 'review') {
    focusSourceRegion(null);
    byId('source-editor').value = state.correctionText ?? state.sourceText ?? '';
    renderSourcePreview();
    byId('formula-preview').open = window.readingMath.mathRanges(state.sourceText || '').length > 0
      || Boolean(window.readingMath.firstInvalidMathDelimiter(state.sourceText || ''));
    byId('source-correction').open = serviceText || expressionCheck.editing() || !byId('formula-preview').open;
    byId('source-correction').querySelector('p.muted').hidden = serviceText && !byId('formula-preview').open;
    byId('formula-preview').hidden = serviceText && !byId('formula-preview').open;
    const target = expressionCheck.comparing() ? 'ink-label' : expressionCheck.editing() ? 'source-editor' : 'review-title';
    if (mode !== 'image') byId(target).focus({ preventScroll: true });
  }
  byId('reading-content').hidden = state.phase === 'review' || mode === 'image';
  byId('reading-content').setAttribute('aria-labelledby', mode === 'parallel' ? 'tab-parallel' : 'tab-translation');
  byId('reading-hint').hidden = state.explainSupported || (mode !== 'parallel' && !sourceOpen.size) || !segments.length;
  byId('reading-hint').textContent = '选中英文词句可单独翻译。解释术语需要配置模型。';
  byId('recovery').hidden = !['error', 'partial', 'stopped'].includes(state.phase);
  byId('settings').hidden = state.phase === 'stopped';
  byId('ink-fallback').hidden = state.phase !== 'error' || state.handwritingComparison !== 'fallback';
  byId('retry').hidden = !state.sourceText && !state.imageReading;
  const retryText = state.phase === 'stopped' ? '继续翻译' : '重试这段文字';
  byId('retry').lastChild.textContent = !state.imageReading ? '重试未完成段落'
    : state.imageTextReady ? retryText : '重新读这张图';
  byId('original').hidden = mode !== 'image' || !state.image;
  byId('ink-choices').hidden = !state.handwritingAvailable || !state.image
    || (working && (!state.canStopForCrop || state.imageTextReady));
  for (const option of byId('ink-choices').querySelectorAll('[data-ink]')) {
    option.hidden = option.dataset.ink === state.handwriting;
  }
  const figure = Boolean(state.captionOnly && state.image);
  byId('figure-reading').hidden = !figure || !byId('loading').hidden;
  if (!figure) byId('figure-image').removeAttribute('src');
  for (const id of ['source-image', 'correction-image', ...(figure ? ['figure-image'] : [])]) {
    if (byId(id).getAttribute('src') === state.image) continue;
    if (state.image) byId(id).src = state.image;
    else byId(id).removeAttribute('src');
  }
  formulaViewer.render(state, mode, compareFormula);
  byId('correction-reference').hidden = !state.image;
  byId('source-text').textContent = state.sourceText || '';
  byId('edit-source').hidden = !state.canEditSource;
  byId('edit-source').disabled = working;
  byId('copy').title = asFormula ? '复制公式 LaTeX' : '复制完整译文';
  byId('copy').setAttribute('aria-label', byId('copy').title);
  byId('copy').disabled = !['done', 'translating'].includes(state.phase) || !state.translation
    || !segments.length || segments.some((segment) => segment.status !== 'done');
  byId('formula-tools').hidden = !state.image || state.imageReading || (!['review', 'recognizing', 'error'].includes(state.phase) && mode !== 'image');
  byId('recognize-formulas').hidden = !state.formulaSupported;
  byId('recognize-formulas').disabled = working;
  byId('formula-unavailable').hidden = state.formulaSupported;
  byId('formula-destination').hidden = !state.formulaSupported;
  byId('formula-notice').textContent = state.formulaNotice || '';
  if (state.formulaStatus) byId('formula-tools').open = true;
  byId('translation').toggleAttribute('data-ink-formula', ink);
  byId('translation').toggleAttribute('data-single-formula', asFormula);
  renderSegments(segments, { waitingForText, compareFormula: compareFormula || asFormula });
  if (formulaViewer.linkNumbers() && !copyTimer && !state.lookup && state.phase === 'done') {
    byId('status').textContent = '点带下划线的编号核对原式';
  }
  requestAnimationFrame(refreshMathCues);
  const lookup = state.lookup;
  lookupMarker.paint(segmentNodes.get(lookup?.segmentId), lookup, state.lookupSequence);
  byId('lookup-locate').hidden = !lookupMarker.active || !lookup?.originalRange || lookup.kind === 'clarification';
  byId('lookup-panel').hidden = !lookup && !state.lookupNotice;
  const showCheck = lookup?.kind === 'clarification' && lookup.question && !lookup.quote
    && ['loading', 'done'].includes(state.lookupStatus);
  window.readingCaseView?.showEvidence(showCheck ? segmentNodes.get(lookup.segmentId)?.check : null, Boolean(state.image), showCheck ? lookup.question : null);
  const directed = showCheck && !state.image && segmentNodes.get(lookup.segmentId)?.condition;
  // A checked answer already spells out the implication. The existing
  // source button opens the same two-way comparison with one click.
  window.readingConditions.show(lookup?.conditionFact ? null : directed);
  if (!lookup && !byId('clarify-source').hidden) compareClarification(false);
  byId('lookup-back').hidden = !state.canReturnToComparison;
  if (lookup || state.lookupNotice) {
    if (!previousLookup || previousLookup.quote !== lookup?.quote || previousLookup.segmentId !== lookup?.segmentId
      || previousLookup.question !== lookup?.question || (previousLookup.kind === 'clarification' && lookup?.kind !== 'clarification')) {
      compareClarification(false);
      byId('lookup-body').scrollTop = byId('lookup-panel').scrollTop = 0;
      byId('lookup-evidence').open = false;
    }
    const clarification = lookup?.kind === 'clarification';
    const concept = lookup?.kind === 'concept' || (!clarification && lookup?.kind !== 'translation'
      && (lookup?.reference || lookup?.localCard || ['defined', 'contextual', 'general', 'unverified'].includes(lookup?.basis)
        || (lookup?.contextual ?? (!lookup?.meaning && state.explainSupported))));
    byId('clarify-compare').hidden = !clarification;
    byId('lookup-panel').toggleAttribute('data-question', clarification && state.lookupStatus !== 'error');
    byId('lookup-panel').toggleAttribute('data-asked', Boolean(clarification && lookup.question));
    byId('lookup-panel').toggleAttribute('data-formula-fact', Boolean(clarification && lookup.formulaFact));
    const basis = state.captionOnly ? ' · 仅依据图注' : state.handwriting ? ' · 依据确认稿' : state.image ? ' · 依据识别文字' : '';
    const composing = state.lookupStatus === 'composing';
    const scope = lookup?.originalRange ? '问选中的英文' : lookup?.quote ? '问选中的中文'
      : state.captionOnly ? '问这段图注' : asFormula ? '问这条公式' : single ? '问这一段' : `问第 ${lookup?.segmentId + 1} 段`;
    const fragment = state.lookupStatus === 'error' && clarification && lookup?.fragment;
    const isolated = concept && !lookup?.reference && !lookup?.localCard && asEntry(segments)
      && lookup?.quote === state.sourceText && (state.lookupStatus === 'loading' || lookup.basis === 'general');
    byId('lookup-panel').toggleAttribute('data-entry', Boolean(isolated));
    const gloss = isolated || concept && !lookup?.reference && !lookup?.localCard
      && (state.lookupStatus === 'loading' || (state.lookupStatus === 'done' && lookup?.basis === 'contextual'))
      && /^[\p{L}\p{M}\p{N}'’ \u2010\u2011-]{1,30}$/u.test(lookup?.quote || '');
    byId('lookup-panel').toggleAttribute('data-gloss', Boolean(gloss));
    byId('lookup-title').textContent = composing ? scope
      : fragment ? '原式片段 · 回答不完整'
      : clarification && lookup.formulaFact ? '本机核对' + (basis || ' · 依据原式')
      : clarification && lookup.conditionFact === 'translated' ? '条件核对 · AI 翻译分句'
      : clarification && lookup.conditionFact === 'original' ? '条件核对 · 依据英文'
      : directed ? 'AI 回答 · 条件可能读反'
      : clarification ? (lookup.question ? 'AI 回答' : 'AI 讲解') + basis
      : lookup?.reference ? '本文定义 · 本地速查' : lookup?.localCard ? '已存卡片 · 本地解释'
      : gloss ? (state.lookupStatus === 'loading' ? '查词' : 'AI 释义') : concept ? '术语与词句解释' : '词句翻译';
    const quote = lookup?.reference ? window.readingReferences.symbolText(lookup.quote) : lookup?.question || lookup?.quote || '';
    const quoteNode = byId('lookup-quote');
    quoteNode.lang = clarification && (!lookup.originalRange || lookup.question) ? 'zh-CN' : 'en';
    quoteNode.hidden = !quote || (isolated && mode === 'translation');
    quoteNode.toggleAttribute('data-marked', lookupMarker.active && !lookup.question && !lookup.reference);
    window.renderReadingMath(quoteNode, quote);
    const showBasis = Boolean(concept && !lookup?.reference && !lookup?.localCard && state.lookupStatus === 'done');
    const basisLabels = {
      defined: '原文给出定义（模型判断）',
      contextual: '根据本段用法解释',
      general: isolated ? '通用释义 · 未提供原句' : '通用释义 · 模型未找到原文定义',
      unverified: '模型解释 · 原文依据未确认',
    };
    const origin = byId('lookup-basis');
    const parent = gloss ? byId('lookup-title').parentElement : byId('lookup-result');
    if (origin.parentElement !== parent) {
      if (gloss) byId('lookup-title').after(origin);
      else parent.prepend(origin);
    }
    origin.hidden = !showBasis;
    byId('lookup-basis').textContent = showBasis ? basisLabels[lookup?.basis] || basisLabels.unverified : '';
    const preview = state.lookupStatus === 'loading' && state.lookupPreview?.quote === lookup?.quote ? state.lookupPreview : null;
    const lookupSegment = clarification && segments.find(segment => segment.id === lookup?.segmentId);
    limits.explanation(state, lookupSegment);
    window.renderReadingMath(byId('lookup-meaning'), state.lookupStatus === 'loading'
      ? preview?.meaning || progress.stageLabel(state.localLookupStage) || '正在结合这段原文解释…' : fragment ? '$' + fragment + '$' : lookup?.meaning || '', {
      append: Boolean(preview), imageMath: imageMath(lookupSegment),
      quotedFrom: state.lookupStatus === 'done' ? lookupSegment?.source : undefined,
    });
    byId('lookup-meaning').setAttribute('aria-busy', String(state.lookupStatus === 'loading'));
    byId('meaning-label').hidden = gloss || lookup?.reference || !concept || state.lookupStatus !== 'done';
    byId('lookup-meaning').hidden = Boolean(lookup?.reference) || composing;
    byId('lookup-note').hidden = Boolean(lookup?.reference);
    window.renderReadingMath(byId('lookup-note'), lookup?.note || '');
    byId('note-label').hidden = gloss || lookup?.reference || lookup?.basis === 'general' || !lookup?.note;
    const showEvidence = showBasis && Boolean(lookup?.sourceQuote);
    byId('lookup-evidence').hidden = !showEvidence;
    byId('lookup-evidence').querySelector('summary').textContent = lookup?.basis === 'defined' ? '查看原文定义句' : '查看引用片段';
    window.renderReadingMath(byId('lookup-evidence-quote'), showEvidence ? lookup.sourceQuote : '');
    byId('lookup-notice').hidden = !state.lookupNotice && !preview;
    byId('lookup-notice').textContent = state.lookupNotice || (preview ? '正在继续生成…' : '');
    byId('lookup-settings').hidden = Boolean(fragment)
      || (state.lookupStatus !== 'error' && (clarification || concept || state.lookupStatus !== 'done'));
    byId('lookup-settings').textContent = state.lookupStatus === 'error' ? '打开设置' : '配置模型，获取概念与上下文解释';
    byId('save-term').toggleAttribute('data-saved', state.saveStatus === 'saved');
    byId('save-term').disabled = state.lookupStatus !== 'done' || state.saveStatus === 'saving' || !lookup?.meaning;
    byId('save-term').parentElement.hidden = clarification || Boolean(lookup?.reference && (!lookup.meaning || !lookup.referenceSource));
    const blocked = ['pending', 'deferred', 'inaccessible'].includes(state.saveStatus);
    byId('pending-library').hidden = !blocked;
    byId('pending-library').textContent = state.saveStatus === 'inaccessible' ? '检查卡片盒' : '去卡片盒下载';
    byId('save-note').hidden = blocked || (gloss && !state.saveStatus);
    byId('save-term').textContent = state.saveStatus === 'saving' ? '正在保存…' : state.saveStatus === 'saved' ? '打开卡片'
      : state.saveStatus === 'deferred' ? '重试保存' : lookup?.reference ? '存为知识卡片' : '存为卡片';
    byId('save-note').textContent = state.saveStatus === 'saved' ? '已保存在本地' : state.saveStatus === 'error' ? '保存失败，可重试' : lookup?.reference ? '保留为长期知识' : '保留解释与这段原文';
  }
  scheduleReadingFit();
  if (state.lookupStatus === 'done') scheduleEntryFit();
  previousPhase = state.phase;
  window.readingReferences.render(state);
  const reveal = lookupReveal, panel = byId('lookup-panel');
  if (saveFailed) {
    // The explanation may now need an extra line. Keep the two recovery
    // actions together without moving the underlying reading or a new lookup.
    requestAnimationFrame(() => {
      if (panel.hidden || state.collapsed || state.lookupSequence !== next.lookupSequence
          || state.saveStatus !== next.saveStatus) return;
      const row = byId('save-term').parentElement;
      if (row.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom) {
        panel.scrollTop = panel.scrollHeight;
      }
    });
  }
  if (reveal && !reveal.scheduled && !panel.hidden
    && (lookup?.quote === reveal.quote || state.lookupStatus === 'error')) {
    reveal.scheduled = true;
    requestAnimationFrame(() => {
      if (lookupReveal !== reveal || reveal.request !== lookupRequest) return;
      lookupReveal = null;
      if (panel.hidden || state.collapsed) return;
      if (state.lookupStatus === 'composing') {
        questions.focus();
        return;
      }
      const rect = panel.getBoundingClientRect();
      if (reveal.fromPage && reveal.quote === state.lookup?.quote) lookupMarker.reveal();
      // Only the user's new lookup may move the page, never its later results.
      if (rect.bottom <= 0 || rect.top >= window.innerHeight) panel.scrollIntoView({ block: 'start' });
    });
  }
}

// On short, zoomed cards the document itself scrolls. When the toolbar has
// gone offscreen, keep its actions on the edge with room around the selection.
function placeSelectionBar() {
  const bar = byId('selection-bar');
  if (bar.hidden) return;
  const toolbar = bar.parentElement.getBoundingClientRect();
  const selection = window.getSelection();
  if ((toolbar.top >= 0 && toolbar.bottom <= innerHeight) || !selection?.rangeCount) {
    delete bar.dataset.edge;
    return;
  }
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const edge = innerHeight - rect.bottom > rect.top ? 'bottom' : 'top';
  if (bar.dataset.edge !== edge) bar.dataset.edge = edge;
}

function selectionTarget(range) {
  if (!state || state.collapsed || !['done', 'partial', 'translating'].includes(state.phase)) return;
  const element = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
  const paragraph = element?.closest('.source-paragraph, .translation-paragraph, #clarify-source, #clarify-translation');
  if (!paragraph || !paragraph.contains(range.endContainer)) return;
  const translated = paragraph.classList.contains('translation-paragraph') || paragraph.id === 'clarify-translation';
  const inComparison = paragraph.id === 'clarify-source' || paragraph.id === 'clarify-translation';
  const segmentId = Number(paragraph.dataset.segmentId);
  const segment = state.segments.find(item => item.id === segmentId);
  if (!segment || (inComparison && (!paragraph.offsetWidth || state.lookup?.kind !== 'clarification'
    || state.lookup.segmentId !== segmentId || paragraph.dataset.mathSource !== (translated ? segment.translation : segment.source)))) return;
  if (translated && (!state.explainSupported || segment.status !== 'done')) return;
  const sourceSelection = window.readingMathSelection(paragraph, range);
  if (!sourceSelection?.text.trim() || sourceSelection.text.length > 1500) return;
  const { start, end, text } = sourceSelection;
  const choice = { segmentId, start, end, ...(translated ? { target: 'translation' } : {}),
    ...(inComparison ? { fromComparison: state.lookupSequence } : {}) };
  return { revision: state.revision, translated, inComparison, text, choice, segment };
}

function captureSelection() {
  const selection = window.getSelection();
  const target = selection?.rangeCount && !selection.isCollapsed && selectionTarget(selection.getRangeAt(0));
  if (!target) {
    byId('selection-bar').hidden = true;
    return;
  }
  const { translated, inComparison, text, choice, segment } = target;
  const { start, end } = choice;
  if (!translated && !inComparison && progress.waitingForSource(state, segment)) sourceOpen.add(segment.id);
  selected = choice;
  byId('selection-preview').lang = translated ? 'zh-CN' : 'en';
  byId('selection-preview').textContent = text;
  byId('lookup-selection').lastChild.textContent = translated ? '讲讲这里' : state.explainSupported ? '解释所选' : '翻译所选';
  byId('ask-selection').setAttribute('aria-label', translated
    ? '问这一处，直接问选中的中文' : '问这一处，直接问选中的英文');
  byId('ask-selection').hidden = !state.explainSupported || segment.status !== 'done';
  byId('selection-bar').hidden = false;
  limits.selection(state, segment, text, translated ? undefined : { start, end });
  placeSelectionBar();
}

byId('confirm').onclick = () => { setMode('translation'); return act('translate', { revision: state?.revision, text: byId('source-editor').value }); };
byId('confirm-edits').onclick = byId('confirm').onclick;
byId('source-editor').oninput = () => {
  if (!expressionCheck.editing() && byId('source-editor').value !== state?.sourceText) focusSourceRegion(null);
  renderSourcePreview();
};
byId('correction-zoom').onclick = () => {
  if (expressionCheck.toggleZoom()) return;
  const zoomed = byId('correction-image-frame').classList.toggle('zoomed');
  byId('correction-zoom').setAttribute('aria-pressed', String(zoomed));
  byId('correction-zoom').textContent = zoomed ? '看全' : '放大';
  requestAnimationFrame(centerSourceRegion);
};
byId('recognize-formulas').onclick = async () => {
  await act('recognize-formulas', { revision: state?.revision, sendImage: true,
    ...(state?.phase === 'review' ? { text: byId('source-editor').value } : {}) });
  if (state?.phase === 'review') setMode('translation');
};
byId('retry').onclick = () => act('translate', { revision: state?.revision, retryFailed: true });
byId('review-retake').onclick = () => act('retake');
byId('restored').querySelector('button').onclick = () => { byId('restored').hidden = true; };
for (const id of ['figure-open', 'figure-preview', 'notice-image', 'waiting-preview', 'ink-original']) {
  byId(id).onclick = () => setMode('image', true);
}
byId('notice-retake').onclick = () => act('retake');
for (const button of byId('ink-choices').querySelectorAll('[data-ink]')) {
  button.onclick = async () => {
    const message = byId('ink-result');
    message.hidden = true;
    button.disabled = true;
    const result = await act('read-handwriting', { mode: button.dataset.ink, revision: state.revision });
    button.disabled = false;
    if (result?.replaced) {
      setMode('translation', true);
    } else {
      message.textContent = result?.success ? '已另开一张手写卡片，原卡保留。'
        : result?.errorCode === 'reading-card-limit' ? '请先关闭几张阅读卡片再试。'
          : '未能转写，请检查本机手写包和阅读设置。';
      message.hidden = false;
    }
  };
}
byId('ink-fallback').onclick = byId('ink-compare').onclick = () =>
  act('compare-handwriting', { revision: state.revision, cancel: state.handwritingComparison === 'pending' });
byId('retake').onclick = () => act('retake');
for (const id of ['settings', 'footer-settings', 'lookup-settings']) byId(id).onclick = () => act('settings');
byId('edit-source').onclick = async () => {
  if (state?.phase !== 'review' && !await act('review')) return;
  setMode('translation');
  if (expressionCheck.comparing()) expressionCheck.editInk();
  byId('source-correction').open = true;
  byId('formula-preview').open = false;
  byId('source-editor').focus({ preventScroll: true });
  if (expressionCheck.editing()) {
    byId('scroll-area').scrollTop = 0;
    return;
  }
  byId(state?.notice ? 'notice' : 'source-correction').scrollIntoView({ block: 'start' });
};
byId('review-image').onclick = () => setMode('image');
byId('review-cancel').onclick = async () => {
  const correction = expressionCheck.editing();
  if (!await act('cancel-review')) return;
  setMode('translation');
  if (expressionCheck.resetDraft()) return;
  if (correction) document.querySelector('.correct-expression:not([hidden])')?.focus({ preventScroll: true });
};
byId('lookup-close').onclick = dismissLookup;
byId('lookup-locate').onclick = () => {
  const source = segmentNodes.get(state.lookup?.segmentId)?.source;
  if (!source || !lookupMarker.active) return;
  if (mode !== 'parallel' && (source.hidden || mode === 'image')) {
    const previous = mode;
    setMode('parallel');
    modeBeforeLocate = previous;
  }
  lookupMarker.reveal(true);
};
byId('lookup-back').onclick = returnToComparison;
function showConditionSource() {
  const node = segmentNodes.get(state.lookup?.segmentId);
  compareClarification(true, (node?.condition?.open && node.source.dataset.assume) || 'left');
  byId('lookup-body').querySelector('.condition-check summary')?.focus();
}
byId('clarify-compare').onclick = () => {
  const open = byId('clarify-source').hidden;
  if (open && state.lookup?.conditionFact) showConditionSource();
  else compareClarification(open);
};
byId('check-direction').onclick = showConditionSource;
byId('save-term').onclick = () => act(state?.saveStatus === 'saved' ? 'library' : 'save-term');
byId('library').onclick = () => act('library');
byId('pending-library').onclick = byId('library').onclick;
function clearSelection() {
  window.getSelection()?.removeAllRanges();
  selected = null;
  byId('selection-bar').hidden = true;
}

byId('clear-selection').onmousedown = event => event.preventDefault();
byId('clear-selection').onclick = clearSelection;
byId('lookup-selection').onmousedown = (event) => event.preventDefault();
byId('lookup-selection').onclick = () => selected && requestLookup(selected);
byId('ask-selection').onmousedown = event => event.preventDefault();
byId('ask-selection').onclick = () => {
  if (selected) requestLookup({ target: 'original', ...selected, compose: true });
};
byId('copy').onclick = async () => {
  if (await act('copy')) {
    clearTimeout(copyTimer);
    comparison.allowPaging(false);
    byId('status').textContent = handwrittenFormula() || standaloneFormula() ? '已复制公式' : '已复制译文';
    copyTimer = setTimeout(() => { copyTimer = null; if (state) render(state); }, 1800);
  }
};
byId('image-zoom').onclick = () => {
  const zoomed = byId('original').classList.toggle('zoomed');
  byId('image-zoom').setAttribute('aria-pressed', String(zoomed));
  byId('image-zoom').textContent = zoomed ? '适应宽度' : '原始尺寸';
};
function changeFont(delta) {
  fontSize = Math.max(13, Math.min(24, fontSize + delta));
  document.documentElement.style.setProperty('--reading-size', `${fontSize}px`);
  byId('smaller').disabled = fontSize === 13;
  byId('larger').disabled = fontSize === 24;
  byId('current-size').textContent = String(fontSize);
  byId('appearance').title = '调整阅读字号 · 当前 ' + fontSize;
  for (const node of segmentNodes.values()) if (node.section.hasAttribute('data-entry')) entryLayout(node);
  expressionCheck.fit();
  comparison.reflow();
  scheduleReadingFit();
  requestAnimationFrame(refreshMathCues);
}
byId('smaller').onclick = () => changeFont(-1);
byId('larger').onclick = () => changeFont(1);
byId('normal-size').onclick = () => changeFont(16 - fontSize);
document.querySelectorAll('[role="tab"]').forEach((button) => {
  button.onclick = () => setMode(button.dataset.mode);
  button.onkeydown = (event) => {
    const modes = Array.from(document.querySelectorAll('.tabs [role="tab"]:not([hidden])'), tab => tab.dataset.mode);
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1
      : (modes.indexOf(mode) + (event.key === 'ArrowRight' ? 1 : modes.length - 1)) % modes.length;
    setMode(modes[index], true);
  };
});
window.installPointLookup(selectionTarget, choice => {
  const segment = state.segments.find(item => item.id === choice.segmentId);
  if (progress.waitingForSource(state, segment)) sourceOpen.add(segment.id);
  requestLookup(choice);
});
document.addEventListener('selectionchange', captureSelection);
window.addEventListener('scroll', placeSelectionBar, { passive: true });
window.addEventListener('resize', placeSelectionBar);
window.addEventListener('resize', () => requestAnimationFrame(refreshMathCues));
document.fonts.ready.then(refreshMathCues);
document.fonts.addEventListener('loadingdone', () => requestAnimationFrame(refreshMathCues));
function questionKey(event) {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
    && byId('selection-bar').hidden && !state?.collapsed && !byId('lookup-panel').hidden && !byId('clarify-form').hidden
    && !event.target.closest?.('textarea, [contenteditable], input:not(#clarify-question)')) {
    event.preventDefault();
    if (!event.repeat) questions.focus();
    return;
  }
  if (event.repeat && event.target === byId('clarify-question')) {
    // Holding down the shortcut must not send a previously saved draft.
    event.preventDefault();
    return;
  }
  if (event.repeat || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey
    || ![document.body, byId('reading-content'), byId('clarify-source')].includes(event.target)
    || byId('selection-bar').hidden || byId('ask-selection').hidden) return;
  captureSelection();
  if (byId('selection-bar').hidden || byId('ask-selection').hidden) return;
  event.preventDefault();
  byId('ask-selection').click();
}
document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || byId('crop-dialog').open || byId('ink-palette').open) return;
  if (window.readingReferences.handleKey(event)) { event.preventDefault(); return; }
  if (event.key === 'Enter') return questionKey(event);
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'w') { event.preventDefault(); act('close'); }
  else if (event.key === 'Escape') {
    event.preventDefault();
    if (byId('processing-info').open) byId('processing-info').open = false;
    else if (expressionCheck.cancelSymbol() || expressionCheck.exitZoom()) return;
    else if (state?.handwritingDraft && !byId('review').hidden && !expressionCheck.comparing()
      && !byId('review-cancel').hidden) byId('review-cancel').click();
    else if (!byId('selection-bar').hidden) clearSelection();
    else if (state?.lookup || state?.lookupNotice) dismissLookup();
    else if (!formulaViewer.escape()) act('close');
  }
});
window.readingReferences.init(act);
// Only the first reply carries recovery data (e.g. an unfinished edit).
// Keep at most the latest push until that reply has been applied.
let starting = true;
let pendingView = null;
window.readingPin.subscribe(next => {
  if (!starting) render(next);
  else if (!pendingView || next.viewSequence >= pendingView.viewSequence) pendingView = next;
});
window.readingPin.onStage?.(({ revision, sequence, stage }) => {
  if (!state || revision !== state.revision) return;
  const lookup = sequence !== undefined;
  if (lookup && (sequence !== state.lookupSequence || state.lookupStatus !== 'loading')) return;
  if (!lookup && !['recognizing', 'translating', 'explaining'].includes(state.phase)) return;
  render({ ...state, [lookup ? 'localLookupStage' : 'localStage']: stage === 'ready' ? '' : stage });
});
act('ready').then(() => {
  starting = false;
  if (pendingView && (!state || pendingView.viewSequence > state.viewSequence)) render(pendingView);
  pendingView = null;
});
