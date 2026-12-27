'use strict';

window.createInkEditor = function createInkEditor(commit, onFit) {
  const get = id => document.getElementById(id);
  const review = get('review'), preview = get('expression-preview'), input = get('ink-input');
  new ResizeObserver(() => { if (notes && original) fit(); }).observe(preview);
  const keys = get('ink-keys'), versions = get('ink-versions'), symbols = window.inkSymbols;
  const mark = get('ink-mark');
  const levels = [...get('ink-level').querySelectorAll('button')];
  const history = [];
  const palette = window.createInkPalette(trySymbol);
  let firstChange = 0;
  let working = null, pending = null, canMove = false;
  let original = null, other = null, current = null, parsed = null;
  let index = -1, level = 'base';

  let notes = false, revision = null, differences = null;
  const markNotes = window.createNotePreview(get, (source, expected, next) => {
    if (!notes || current !== source || revision !== expected) return false;
    saveDraft(next);
    return true;
  });
  function begin(source, mode) {
    revision = null;
    notes = mode === 'note';
    differences = null;
    dismiss(false);
    original = current = source;
    other = parsed = null;
    history.length = 0;
    controls();
  }

  function offer(alternative, recheck) {
    if (!original) return;
    const changed = notes && recheck !== revision;
    revision = recheck;
    if (alternative && alternative !== other) {
      other = alternative;
      if (notes) differences = window.inkNote.compare(original, other);
    } else if (!changed) return;
    controls();
  }

  function controls() {
    const hasChoice = Boolean(other && (current === original || current === other));
    versions.hidden = !hasChoice;
    get('ink-first').textContent = '稿一';
    get('ink-second').textContent = '稿二';
    get('ink-first').setAttribute('aria-pressed', String(current === original));
    get('ink-second').setAttribute('aria-pressed', String(current === other));
    const grid = parsed && symbols.matrixShape(current);
    get('ink-title').textContent = grid ? grid.rows + ' 行 ' + grid.columns + ' 列'
      : hasChoice ? '两稿不同' : history.length ? '已修改' : '转写草稿';
    get('ink-split').hidden = !grid?.separate;
    get('ink-undo').hidden = !history.length;
    get('ink-point').hidden = !parsed || Boolean(grid?.separate);
    get('ink-edit').textContent = parsed ? '改整式' : '修改';
    preview.querySelectorAll('[data-different]').forEach(el => el.removeAttribute('data-different'));
    firstChange = 0;
    const point = get('ink-point');
    point.textContent = '点符号修改';
    if (notes) return markNotes({ hasChoice, original, current, revision, differences, modified: history.length > 0 });
    if (!parsed || !hasChoice) return;
    const alt = symbols.editable(current === original ? other : original);
    if (!alt) return;
    const diffs = symbols.differences(parsed, alt);
    firstChange = diffs[0] ?? 0;
    if (diffs.length) point.textContent = '查看差别';
    const changed = new Set(diffs);
    for (const el of preview.querySelectorAll('[data-symbol]')) {
      if (changed.has(Number(el.dataset.symbol))) el.toggleAttribute('data-different', true);
    }
  }

  // Give small, nested fractions enough room for their indices. Never
  // shrink a wide expression below the reader's selected text size.
  function fit() {
    if (!original || !review.hasAttribute('data-compare-ink') || !preview.clientHeight) return;
    if (notes) {
      window.fitNoteFormulas(preview);
      onFit();
      return;
    }
    const display = preview.querySelector('.math-block .katex-display');
    if (!display) return;
    const { width, height } = display.getBoundingClientRect();
    if (!width || !height) return;
    const base = parseFloat(getComputedStyle(preview).fontSize);
    const px = parseFloat(getComputedStyle(display).fontSize);
    const scale = Math.min((preview.clientWidth - 27) / width, (preview.clientHeight - 17) / height);
    display.style.fontSize = Math.max(base, Math.floor(Math.min(1.75 * base, scale * px))) + 'px';
    if (index >= 0) peek();
    onFit();
  }

  function show(text, valid) {
    if (!original) return;
    current = text;
    const result = !notes && valid && symbols.editable(text);
    parsed = result && (preview.querySelector('[data-symbol]') || window.traceReadingSymbols(preview, result)) ? result : null;
    if (!notes) preview.setAttribute('aria-label', parsed ? '公式草稿。按回车修改符号。' : '公式草稿');
    controls();
    fit();
    if (document.fonts.status === 'loading') document.fonts.ready.then(fit);
  }

  function dismiss(focus = true, restore = true) {
    palette.close();
    if (index < 0) return false;
    index = -1;
    pending = working = null;
    canMove = false;
    get('ink-label').textContent = '手写公式';
    get('ink-keep').removeAttribute('aria-label');
    get('ink-step').removeAttribute('title');
    review.removeAttribute('data-changing-symbol');
    keys.hidden = get('ink-step').hidden = get('ink-error').hidden = true;
    for (const el of preview.querySelectorAll('[data-picked],[data-pending]')) {
      el.removeAttribute('data-picked');
      el.removeAttribute('data-pending');
    }
    if (restore && preview.dataset.mathSource !== current) {
      window.renderReadingMath(preview, current, { imageMath: true });
      show(current, true);
    }
    if (focus) preview.focus({ preventScroll: true });
    return true;
  }

  function selectLevel(value) {
    level = value;
    for (const el of levels) el.setAttribute('aria-pressed', String(level === el.dataset.level));
    get('ink-error').hidden = true;
  }

  function refreshMark() {
    if (mark.hidden) return;
    mark.disabled = !symbols.markedLetter(input.value, '');
    mark.textContent = mark.value ? palette.accentName(mark.value) : '加标记';
    mark.title = mark.value ? '更换或去掉字母上方的标记' : '在字母上方加标记';
    mark.setAttribute('aria-label', mark.value ? '更换或去掉' + mark.textContent : '加标记');
  }

  function edit(i) {
    if (!parsed?.tokens[i] || !review.hasAttribute('data-compare-ink')) return;
    if (index >= 0 && !canMove) return warn();
    working = index < 0 ? parsed : pending;
    pending = working;
    canMove = true;
    index = i;
    const token = working.tokens[i];
    keys.hidden = get('ink-step').hidden = false;
    review.toggleAttribute('data-changing-symbol', true);
    outline(working, true);
    get('ink-index').textContent = (i + 1) + ' / ' + parsed.tokens.length;
    input.value = token.label;
    input.setAttribute('aria-label', '将 ' + token.label + ' 改成');
    get('ink-level').hidden = !token.canShift;
    selectLevel(token.level);
    mark.hidden = !token.accent;
    mark.value = token.accent?.name || '';
    refreshMark();
    const suggestions = get('ink-suggestions');
    suggestions.replaceChildren();
    for (const value of similarSymbols(token.label)) {
      const button = document.createElement('button');
      button.textContent = value;
      button.onclick = () => trySymbol(value);
      suggestions.append(button);
    }
    input.focus({ preventScroll: true });
    input.select();
    peek();
  }

  function trySymbol(value) {
    if (index < 0) return;
    input.value = value;
    updatePreview();
    input.focus({ preventScroll: true });
    input.select();
  }

  function peek() {
    const node = preview.querySelector('[data-picked]');
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function choose(text) {
    if (!text || current === text || !original) return;
    commit(text);
    preview.focus({ preventScroll: true });
  }

  // Each new selection starts from the last valid preview. Keep the
  // submitted text and undo history untouched until the reader applies it.
  function candidate() {
    const token = working?.tokens[index];
    if (!token) return null;
    const name = mark.hidden ? null : mark.value;
    if (input.value === token.label && level === token.level && name === (token.accent?.name ?? null)) {
      return working;
    }
    const next = symbols.change(working, index, input.value, level, name);
    return next && canDisplay(next) ? symbols.editable(next) : null;
  }

  function outline(plan, stable) {
    const indices = stable ? new Set(symbols.changedPositions(plan, parsed)) : new Set();
    const changed = plan.source !== current;
    get('ink-step').title = changed ? '应用前可以接着点其他符号' : '';
    get('ink-label').textContent = !pending ? '检查输入' : !changed ? '手写公式'
      : !stable ? '请先应用' : indices.size > 1 ? indices.size + ' 处待应用' : '可接着点下一处';
    get('ink-keep').setAttribute('aria-label', indices.size > 1 ? '应用全部 ' + indices.size + ' 处修改' : '应用');
    get('ink-prev').disabled = !stable || index === 0;
    get('ink-next').disabled = !stable || index === parsed.tokens.length - 1;
    for (const el of preview.querySelectorAll('[data-symbol]')) {
      const at = Number(el.dataset.symbol);
      el.toggleAttribute('data-picked', stable && at === index);
      el.toggleAttribute('data-pending', at !== index && indices.has(at));
    }
  }

  function updatePreview() {
    if (index < 0) return;
    refreshMark();
    get('ink-error').hidden = true;
    pending = candidate();
    const plan = pending || working;
    window.renderReadingMath(preview, plan.source, { imageMath: true });
    const traced = preview.querySelector('[data-symbol]') || window.traceReadingSymbols(preview, plan);
    canMove = Boolean(pending && traced && plan.tokens.length === parsed.tokens.length);
    outline(plan, canMove);
    fit();
  }

  function warn() {
    get('ink-error').textContent = pending
      ? '符号位置变了。请先应用或取消，再改下一处。'
      : '请填一个符号并核对标记和位置，或取消后用「改整式」。';
    get('ink-error').hidden = false;
    input.focus({ preventScroll: true });
    input.select();
  }

  function apply() {
    if (index < 0) return;
    const result = candidate();
    if (!result) return warn();
    if (result.source === current) return dismiss();
    saveDraft(result.source);
  }

  function saveDraft(next) {
    dismiss(false, false);
    history.push(current);
    if (history.length > 24) history.shift();
    choose(next);
  }

  function canDisplay(next) {
    const part = window.readingMath.mathRanges(next)[0];
    try {
      window.katex.renderToString(part.tex, {
        displayMode: true, trust: false, strict: 'ignore', maxExpand: 500, maxSize: 10, throwOnError: true,
      });
      return true;
    } catch { return false; }
  }

  get('ink-split').onclick = () => {
    const next = symbols.matrixShape(current)?.separate;
    if (next && canDisplay(next)) saveDraft(next);
  };
  get('ink-point').onclick = () => edit(firstChange);
  get('ink-choose').onclick = () => palette.open(working.tokens[index].label);
  get('ink-prev').onclick = () => edit(index - 1);
  get('ink-next').onclick = () => edit(index + 1);
  get('ink-undo').onclick = () => choose(history.pop());
  get('ink-first').onclick = () => choose(original);
  get('ink-second').onclick = () => choose(other);
  get('ink-dismiss').onclick = () => dismiss();
  get('ink-keep').onclick = apply;
  mark.onclick = () => {
    const label = input.value;
    if (!symbols.markedLetter(label, '')) return;
    palette.openAccents(label, mark.value, value => {
      mark.value = value;
      updatePreview();
      input.focus({ preventScroll: true });
      input.select();
    });
  };
  input.addEventListener('input', updatePreview);
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      edit(index + (event.key === 'ArrowRight' ? 1 : -1));
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) apply();
  });
  for (const button of levels) button.onclick = () => {
    selectLevel(button.dataset.level);
    updatePreview();
    input.focus({ preventScroll: true });
  };
  preview.addEventListener('click', event => {
    const part = event.target.closest('[data-symbol]');
    if (part && window.getSelection()?.isCollapsed) edit(Number(part.dataset.symbol));
  });
  preview.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing || !parsed || index >= 0) return;
    event.preventDefault();
    if (!event.repeat) edit(firstChange);
  });
  new ResizeObserver(fit).observe(preview);
  return { begin, offer, show, dismiss, fit };
};

function similarSymbols(s) {
  const families = [
    'O0oθ', '1lIℓ', '2zZ', '5sS', '8Bβ', 'aα', 'bβ', 'cC', 'dδ∂', 'eϵε',
    'gqγ', 'hη', 'kκ', 'mμ', 'nη', 'pPρ', 'rρ', 'tTτ', 'uμυ', 'vVν', 'wω', 'xχ×', 'yγ',
    'ϕφΦ', 'σΣ', 'δΔ', 'θϑΘ', '≤<≥>', '=≠≈', '+−±', '×⋅÷',
    'f∫∮', '∫∬∭∮', 'S∑Σ', 'Π∏π', 'uU∪⋃', 'n∩⋂', 'UV',
  ];
  const group = families.filter(row => row.includes(s)).join('');
  const variants = new Set([...group, s.toUpperCase(), s.toLowerCase()]);
  variants.delete(s);
  return [...variants].filter(v => /^[A-Za-z0-9]$/u.test(v) || group.includes(v)).slice(0, 3);
}
