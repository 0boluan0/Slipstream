'use strict';

const conditionHints = {
  both: '英文前后可以互相推出',
  order: '英文后半句的事要先发生',
  necessary: '英文从前往后推，反过来不一定',
};

// The comparison is disposable. Mirror its choice into the mounted paragraph
// without scrolling the document or reopening a deliberately folded note.
const conditionChoices = new WeakMap();
function rememberCondition(panel, side) {
  if (panel?.open && side) conditionChoices.get(panel)?.(side === 'right' ? 1 : 0, false);
}

function conditionCheck(paragraph, { kind }, label, assume) {
  const panel = document.createElement('details');
  panel.className = 'condition-check';
  panel.dataset.relation = kind;
  const summary = document.createElement('summary');
  const action = document.createElement('span');
  const hint = document.createElement('span');
  hint.textContent = conditionHints[kind];
  summary.append(label, hint, action);
  const toggles = document.createElement('div');
  toggles.setAttribute('role', 'group');
  toggles.setAttribute('aria-label', '按英文原句的顺序判断');
  const result = document.createElement('p');
  result.setAttribute('role', 'status');
  const buttons = ['假设前半句成立', '假设后半句成立'].map((text, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.onclick = () => select(index);
    toggles.append(button);
    return button;
  });
  let side = 'left';
  function showSide(reveal = true) {
    action.textContent = panel.open ? '收起' : '正反看';
    if (panel.open) {
      paragraph.dataset.assume = side;
      if (!reveal || !panel.isConnected) return;
      const mark = paragraph.querySelector('[data-clause="' + side + '"]');
      if (mark && paragraph.scrollHeight > paragraph.clientHeight) {
        const gap = mark.getBoundingClientRect().top - paragraph.getBoundingClientRect().top;
        paragraph.scrollTop += gap - 8;
      }
      // Keep the switch below a pinned quotation when both fit.
      panel.style.scrollMarginTop = paragraph.classList.contains('keep-source')
        ? (paragraph.offsetHeight + 4) + 'px' : '';
      panel.scrollIntoView({ block: 'nearest' });
    } else delete paragraph.dataset.assume;
  }
  function select(index, reveal = true) {
    side = index ? 'right' : 'left';
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    const uncertain = index && kind !== 'both';
    result.toggleAttribute('data-uncertain', Boolean(uncertain));
    result.textContent = uncertain ? '只知道英文后半句，还不能保证前半句成立。'
      : index ? '英文前半句也一定成立。'
        : kind === 'order' ? '说明英文后半句的事已经发生。' : '英文后半句也一定成立。';
    showSide(reveal);
  }
  // Restore a saved assumption without moving the reader's scroll bookmark.
  panel.open = Boolean(assume);
  panel.ontoggle = () => {
    if (panel.isConnected && (!panel.open || !paragraph.dataset.assume)) showSide();
  };
  panel.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing || !panel.open) return;
    event.preventDefault();
    panel.open = false;
    summary.focus();
  };
  panel.append(summary, toggles, result);
  conditionChoices.set(panel, select);
  select(assume === 'right' ? 1 : 0);
  return panel;
}

// Partition the original into flat runs. A passive subject or a possessive
// can be inside a clause. Nested markup would change partial word offsets.
function annotateSource(paragraph, text, cues, clauses) {
  const marks = cues.flatMap(({ start, end }) => [start, end]);
  const edges = [...new Set([0, ...marks, ...clauses.flat(), text.length])].sort((a, b) => a - b);
  const fragment = document.createDocumentFragment();
  for (let i = 1; i < edges.length; i++) {
    const start = edges[i - 1], end = edges[i];
    const anchor = cues.some(cue => start >= cue.start && end <= cue.end);
    const clause = clauses.findIndex(([a, b]) => start >= a && end <= b);
    const part = text.slice(start, end);
    if (!anchor && clause < 0) { fragment.append(part); continue; }
    const node = document.createElement(anchor ? 'mark' : 'span');
    if (anchor) node.className = 'sentence-cue';
    if (clause >= 0) node.dataset.clause = clause ? 'right' : 'left';
    node.textContent = part;
    fragment.append(node);
  }
  paragraph.replaceChildren(fragment);
}

window.annotateReadingSentence = (paragraph, image, assume) => {
  const text = paragraph.dataset.mathSource;
  if (!text || paragraph.children.length || paragraph.textContent !== text) return null;
  const cues = window.readingSentenceCues?.(text);
  if (!cues?.length) return null;
  const note = document.createElement('div');
  note.className = 'sentence-notes';
  note.setAttribute('role', 'note');
  note.setAttribute('aria-label', image ? '按识别文字提示句式' : '原文句式提示');
  const checks = cues.filter(cue => cue.clauses);
  const check = checks.length === 1 ? checks[0] : null;
  annotateSource(paragraph, text, cues, check?.clauses || []);
  for (const cue of cues) {
    const label = document.createElement('strong');
    label.lang = 'en';
    label.textContent = text.slice(cue.start, cue.end);
    if (cue === check) {
      note.append(conditionCheck(paragraph, cue, label, assume));
      continue;
    }
    const line = document.createElement('p');
    line.append(label, ' ' + cue.tip);
    note.append(line);
  }
  return note;
};

// Reuse the existing annotation, including the connector as it was written.
// Never infer a condition from the wording of a question or a streamed answer.
function showCondition(check) {
  const button = document.getElementById('check-direction');
  button.hidden = !check;
  if (!check) return;
  const label = check.querySelector('strong').textContent;
  const hint = conditionHints[check.dataset.relation];
  if (button.firstElementChild.textContent !== label) button.firstElementChild.textContent = label;
  if (button.querySelector('span').textContent !== hint) button.querySelector('span').textContent = hint;
}

function conditionButton(check, index, showSource) {
  if (!check) return;
  const label = check.querySelector('strong').cloneNode(true);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'check-condition';
  button.append(label, '核对条件');
  button.setAttribute('aria-label', '核对条件，第 ' + (index + 1) + ' 段，' + label.textContent);
  button.onclick = () => {
    showSource();
    check.open = true;
    check.querySelector('summary').focus();
  };
  return button;
}

window.readingConditions = { show: showCondition, create: conditionButton, remember: rememberCondition };
