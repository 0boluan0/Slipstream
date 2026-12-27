'use strict';

window.createInkEditor = function createInkEditor(commit, onFit) {
  const get = id => document.getElementById(id);
  const review = get('review'), preview = get('expression-preview'), input = get('ink-input');
  const keys = get('ink-keys'), versions = get('ink-versions'), symbols = window.inkSymbols;
  const levels = [...get('ink-level').querySelectorAll('button')];
  const history = [];
  const palette = window.createInkPalette(trySymbol);
  let firstChange = 0;
  let original = null, other = null, current = null, parsed = null;
  let index = -1, level = 'base';

  function begin(source) {
    dismiss(false);
    original = current = source;
    other = parsed = null;
    history.length = 0;
    controls();
  }

  function offer(alternative) {
    if (!original || !alternative || alternative === other) return;
    other = alternative;
    controls();
  }

  function controls() {
    const hasChoice = Boolean(other && (current === original || current === other));
    versions.hidden = !hasChoice;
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
    const result = valid && symbols.editable(text);
    parsed = result && (preview.querySelector('[data-symbol]') || window.traceReadingSymbols(preview, result)) ? result : null;
    preview.setAttribute('aria-label', parsed ? '公式草稿。按回车修改符号。' : '公式草稿');
    controls();
    fit();
    if (document.fonts.status === 'loading') document.fonts.ready.then(fit);
  }

  function dismiss(focus = true, restore = true) {
    palette.close();
    if (index < 0) return false;
    index = -1;
    review.removeAttribute('data-changing-symbol');
    keys.hidden = get('ink-step').hidden = get('ink-error').hidden = true;
    preview.querySelectorAll('[data-picked]').forEach(el => el.removeAttribute('data-picked'));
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

  function edit(i) {
    if (!parsed || !parsed.tokens[i] || changed() || !review.hasAttribute('data-compare-ink')) return;
    index = i;
    const token = parsed.tokens[i];
    keys.hidden = get('ink-step').hidden = false;
    review.toggleAttribute('data-changing-symbol', true);
    for (const el of preview.querySelectorAll('[data-symbol]')) {
      el.toggleAttribute('data-picked', Number(el.dataset.symbol) === i);
    }
    get('ink-index').textContent = (i + 1) + ' / ' + parsed.tokens.length;
    get('ink-prev').disabled = i === 0;
    get('ink-next').disabled = i === parsed.tokens.length - 1;
    input.value = token.label;
    input.setAttribute('aria-label', '将 ' + token.label + ' 改成');
    get('ink-level').hidden = !token.canShift;
    selectLevel(token.level);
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

  function changed() {
    const token = parsed?.tokens[index];
    return token && (input.value !== token.label || level !== token.level);
  }

  // Keep replacements provisional until Apply. Neither toggling a position
  // nor entering a character writes into the submission field.
  function updatePreview() {
    if (index < 0) return;
    const pending = changed();
    get('ink-error').hidden = true;
    get('ink-prev').disabled = pending || index === 0;
    get('ink-next').disabled = pending || index === parsed.tokens.length - 1;
    const next = pending ? symbols.change(parsed, index, input.value, level) : current;
    const candidate = next && symbols.editable(next);
    const plan = candidate && canDisplay(next) ? candidate : parsed;
    window.renderReadingMath(preview, plan.source, { imageMath: true });
    if (!preview.querySelector('[data-symbol]')) window.traceReadingSymbols(preview, plan);
    for (const el of preview.querySelectorAll('[data-symbol]')) {
      el.toggleAttribute('data-picked', plan.tokens.length === parsed.tokens.length && Number(el.dataset.symbol) === index);
    }
    fit();
  }

  function apply() {
    const token = parsed?.tokens[index];
    if (!token) return;
    if (input.value === token.label && level === token.level) return dismiss();
    const next = symbols.change(parsed, index, input.value, level);
    const candidate = next && symbols.editable(next);
    if (!candidate || !canDisplay(next)) {
      get('ink-error').textContent = !next && level === token.level
        ? '请填一个字母、数或运算符。' : '这里不能直接替换，请用「改整式」。';
      get('ink-error').hidden = false;
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
    saveDraft(next);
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
  get('ink-choose').onclick = () => palette.open(parsed.tokens[index].label);
  get('ink-prev').onclick = () => edit(index - 1);
  get('ink-next').onclick = () => edit(index + 1);
  get('ink-undo').onclick = () => choose(history.pop());
  get('ink-first').onclick = () => choose(original);
  get('ink-second').onclick = () => choose(other);
  get('ink-dismiss').onclick = () => dismiss();
  get('ink-keep').onclick = apply;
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
