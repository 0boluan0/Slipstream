'use strict';

window.createInkEditor = function createInkEditor(commit, onFit) {
  const get = id => document.getElementById(id);
  const review = get('review'), preview = get('expression-preview'), input = get('ink-input');
  const keys = get('ink-keys'), versions = get('ink-versions'), symbols = window.inkSymbols;
  const levels = [...get('ink-level').querySelectorAll('button')];
  const history = [];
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
    get('ink-title').textContent = hasChoice ? '两稿不同' : history.length ? '已修改' : '转写草稿';
    get('ink-undo').hidden = !history.length;
    get('ink-point').hidden = !parsed || hasChoice;
    get('ink-edit').textContent = parsed ? '改整式' : '修改';
    preview.querySelectorAll('[data-different]').forEach(el => el.removeAttribute('data-different'));
    if (!parsed || !hasChoice) return;
    const alt = symbols.identify(current === original ? other : original);
    if (!alt) return;
    const changed = new Set(symbols.differences(parsed, alt));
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
    const result = valid && symbols.identify(text);
    parsed = result && (preview.querySelector('[data-symbol]') || markSymbols(preview, result)) ? result : null;
    preview.setAttribute('aria-label', parsed ? '公式草稿。按回车修改符号。' : '公式草稿');
    controls();
    fit();
    if (document.fonts.status === 'loading') document.fonts.ready.then(fit);
  }

  function dismiss(focus = true, restore = true) {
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
      button.onclick = () => {
        input.value = value;
        updatePreview();
        input.focus({ preventScroll: true });
        input.select();
      };
      suggestions.append(button);
    }
    input.focus({ preventScroll: true });
    input.select();
    peek();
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
    const candidate = next && symbols.identify(next);
    const plan = candidate && canDisplay(next) ? candidate : parsed;
    window.renderReadingMath(preview, plan.source, { imageMath: true });
    if (!preview.querySelector('[data-symbol]')) markSymbols(preview, plan);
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
    const candidate = next && symbols.identify(next);
    if (!candidate || !canDisplay(next)) {
      get('ink-error').textContent = !next && level === token.level
        ? '请填一个字母、数或运算符。' : '这里不能直接替换，请用「改整式」。';
      get('ink-error').hidden = false;
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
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

  get('ink-point').onclick = () => edit(0);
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
    if (!event.repeat) edit(0);
  });
  new ResizeObserver(fit).observe(preview);
  return { begin, offer, show, dismiss, fit };
};

function similarSymbols(s) {
  const families = [
    'O0oθ', '1lIℓ', '2zZ', '5sS', '8Bβ', 'aα', 'bβ', 'cC', 'dδ∂', 'eϵε',
    'gqγ', 'hη', 'kκ', 'mμ', 'nη', 'pρ', 'rρ', 'tτ', 'uμυ', 'vν', 'wω', 'xχ×', 'yγ',
    'ϕφΦ', 'σΣ', 'δΔ', 'θϑΘ', '≤<≥>', '=≠≈', '+−±', '×⋅÷',
  ];
  const group = families.find(row => row.includes(s)) || '';
  const variants = new Set([s.toUpperCase(), s.toLowerCase(), ...group]);
  variants.delete(s);
  return [...variants].filter(v => /^[A-Za-z0-9]$/u.test(v) || group.includes(v)).slice(0, 3);
}

// KaTeX can put a denominator before the numerator in its HTML and join
// several glyphs into a single text node. Use a second, detached rendering
// to trace order, never a search by letter or text order in the source.
function markSymbols(host, parsed) {
  const visible = host.querySelector('.katex-html');
  if (!visible || !parsed) return false;
  const reference = document.createElement('span');
  try {
    window.katex.render(parsed.tagged, reference, {
      displayMode: true, output: 'html', trust: false, strict: 'ignore',
      throwOnError: true, maxExpand: 500, maxSize: 10,
    });
  } catch { return false; }

  function leaves(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const result = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data && node.data !== '\u200b') result.push(node);
    }
    return result;
  }

  const page = leaves(visible);
  const marked = leaves(reference);
  if (page.map(n => n.data).join('') !== marked.map(n => n.data).join('')) return false;
  const expected = parsed.tokens.map(() => '');
  const map = [];
  for (const node of marked) {
    const color = node.parentElement.closest('[style*="color"]')?.style.color || '';
    const match = /^rgb\(159, 72, (\d+)\)$/u.exec(color);
    const index = match ? Number(match[1]) - 1 : -1;
    if (index >= expected.length) return false;
    if (index >= 0) expected[index] += node.data;
    for (let i = 0; i < node.length; i++) map.push(index);
  }
  if (!expected.every((found, i) => found === parsed.tokens[i].label)) return false;

  // Change only the visual text nodes. Keep the original KaTeX layout,
  // accessible MathML, clipboard content and unmodified source string.
  let offset = 0;
  for (const node of page) {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < node.length;) {
      const index = map[offset + i];
      let end = i + 1;
      while (end < node.length && map[offset + end] === index) end++;
      const glyph = node.data.slice(i, end);
      if (index >= 0) {
        const part = document.createElement('span');
        part.dataset.symbol = String(index);
        part.textContent = glyph;
        fragment.append(part);
      } else fragment.append(glyph);
      i = end;
    }
    offset += node.length;
    node.replaceWith(fragment);
  }
  return true;
}
