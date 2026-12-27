'use strict';

// Avoid hiding the last term on narrow reader cards. Keep the whole
// formula scrollable when fitting it would undo a larger reading size.
window.fitNoteFormulas = container => {
  if (!container.clientWidth) return;
  const runs = [...container.querySelectorAll('.math-inline, .math-block:not(.math-tagged)')]
    .filter(el => !el.classList.contains('math-fallback'));
  for (const el of runs) el.style.removeProperty('font-size');
  const measures = runs.map(el => ({
    px: parseFloat(getComputedStyle(el).fontSize), available: el.clientWidth, content: el.scrollWidth,
  }));
  runs.forEach((el, i) => {
    const { px, available, content } = measures[i];
    if (available && available < content) {
      el.style.fontSize = Math.max(13, px * .8, px * (available - 3) / content) + 'px';
    }
  });
  for (const el of runs) el.toggleAttribute('data-pan', el.scrollWidth > el.clientWidth + 1);
};

window.createNotePreview = function createNotePreview(get, replace) {
  const review = get('review'), preview = get('expression-preview');
  const symbols = window.inkSymbols;

  function clearTargets() {
    for (const node of preview.querySelectorAll('[data-recheck]')) {
      node.removeAttribute('data-recheck');
      node.removeAttribute('aria-label');
      node.removeAttribute('tabindex');
      node.removeAttribute('role');
      node.title = node.dataset.previousTitle || '';
      delete node.dataset.previousTitle;
      node.onclick = node.onkeydown = null;
    }
    get('ink-guide').textContent = '请核对文字和符号';
  }

  function attachFormulas({ current, revision, hasChoice, modified }) {
    if (!Number.isSafeInteger(revision)) return clearTargets();
    if (!current || preview.dataset.mathSource !== current || !review.hasAttribute('data-compare-ink')) return;
    const rows = window.readingMath.mathRanges(current);
    const source = current;
    for (const node of preview.querySelectorAll(':scope > [data-source-start]')) {
      const row = rows.find(r => r.start === Number(node.dataset.sourceStart));
      if (!row || node.hasAttribute('data-recheck') || /\\(?:tag|eqno|label)\b/u.test(row.tex)) continue;
      node.tabIndex = 0;
      node.dataset.recheck = '';
      node.setAttribute('role', 'button');
      node.dataset.previousTitle = node.title;
      node.title = '从原图框出这条公式，在本机单独识别';
      node.setAttribute('aria-label', '重认公式 ' + row.tex);
      const recheck = () => {
        if (!review.hasAttribute('data-compare-ink') || !node.isConnected) return;
        window.reselectNoteFormula(node, {
          revision, source, start: row.start, before: source.slice(row.start, row.end),
          replace(next) {
            if (get('source-editor').value !== source || !node.isConnected
              || !review.hasAttribute('data-compare-ink')) return false;
            return replace(source, revision, next);
          },
        });
      };
      node.onclick = () => { if (window.getSelection()?.isCollapsed) recheck(); };
      node.onkeydown = e => {
        if (e.isComposing || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        e.stopPropagation();
        recheck();
      };
    }
    if (preview.querySelector('[data-recheck]')) {
      get('ink-guide').textContent = '点公式可重认';
      if (!hasChoice && !modified) get('ink-title').textContent = '核对草稿';
    }
  }

  function changedLabels(differences) {
    const pair = differences.contrast;
    if (!pair || pair[0] === pair[1]) return null;
    if (pair.every(raw => /^[a-zA-Z]'{0,3}$/u.test(raw)) && pair[0][0] === pair[1][0]) {
      return pair.map(raw => raw[0] + ['', '′', '″', '‴'][raw.length - 1]);
    }
    const labels = pair.map(raw => {
      const token = symbols.editable('\\[' + raw + '\\]')?.tokens;
      return token?.length === 1 && token[0].raw === raw ? token[0].label : '';
    });
    return labels.every(s => s.length === 1) && labels[0] !== labels[1] ? labels : null;
  }

  return function markNotes(state) {
    const { hasChoice, current, original, differences } = state;
    const title = get('ink-title');
    const label = get('ink-label');
    label.textContent = '手写笔记';
    attachFormulas(state);
    if (!hasChoice) return;
    const spans = current === original ? differences.first : differences.second;
    const alt = current === original ? differences.second : differences.first;
    const names = changedLabels(differences);
    if (names) {
      label.textContent = '对照原图选一稿';
      for (const [i, id] of ['ink-first', 'ink-second'].entries()) {
        const detail = document.createElement('b');
        detail.textContent = names[i];
        get(id).append(detail);
      }
    } else if (spans.length) {
      label.textContent = '两稿不同 · 请核对标记';
      title.textContent = '对照';
    } else label.textContent = alt.length ? '另一稿有不同处' : '对照原图看两稿';
    if (preview.querySelector('.original-phrase,.original-math')) return;
    for (const span of spans) window.markReadingRange(preview, span);
    preview.querySelector('.original-phrase,.original-math')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
};
