'use strict';

// One instance per reading window. Drafts and the reply choice live only in
// this renderer. Only the main process can resolve a reply to an exchange.
window.createReadingQuestions = function createReadingQuestions(requestLookup) {
  const get = id => document.getElementById(id);
  const input = get('clarify-question');
  const form = get('clarify-form');
  const option = get('include-turn');
  const details = get('previous-turn');
  const drafts = new Map();
  const keyFor = request => {
    if (!request || request.referenceSymbol !== undefined) return null;
    const target = !request.target || request.target === 'source' ? 'original' : request.target;
    return JSON.stringify([target, request.segmentId, request.start, request.end]);
  };
  let lastRequest, status, replyId, termQuestion;

  function begin(selection) {
    if (selection.compose && !form.hidden && keyFor(selection) === keyFor(lastRequest)
      && (lastRequest.question || status === 'composing')) {
      input.focus();
      return false;
    }
    const request = { ...selection };
    delete request.compose;
    delete request.replyTo;
    delete request.fromComparison;
    lastRequest = request;
    const key = keyFor(request);
    if (request.question) drafts.delete(key);
    input.value = drafts.get(key) || '';
    return true;
  }

  function submit(question) {
    if (!lastRequest || status === 'loading') return;
    const attach = question && replyId && !get('turn-option').hidden && option.checked;
    // A question after looking up a term uses only its position. Do not forward
    // generated definitions, personal cards, or local-reference metadata.
    const target = termQuestion ? { target: 'original', segmentId: lastRequest.segmentId,
      start: lastRequest.start, end: lastRequest.end } : lastRequest;
    return requestLookup({ ...target, ...(question ? { question } : {}), ...(attach ? { replyTo: replyId } : {}) });
  }

  input.oninput = () => {
    const key = keyFor(lastRequest);
    if (!key) return;
    if (input.value) drafts.set(key, input.value);
    else drafts.delete(key);
    if (drafts.size > 8) drafts.delete(drafts.keys().next().value);
  };
  form.onsubmit = event => {
    event.preventDefault();
    const question = input.value.trim();
    if (!form.hidden && question) submit(question);
  };
  get('lookup-retry').onclick = () => {
    if (status === 'error') submit(lastRequest?.question);
  };
  get('focus-question').onclick = focus;
  input.title = get('focus-question').title = '跳到输入框 · ' + window.readingPin.questionShortcut;

  function render(state, previous) {
    if (state.revision !== previous?.revision) drafts.clear();
    const { lookup, lookupStatus } = state;
    if (!lookup && (previous?.lookup || previous?.revision !== state.revision)) {
      lastRequest = null;
      input.value = '';
    } else if (state.returnedComparison || (state.rendererRestored && !previous)) {
      lastRequest = state.resumeLookup || null;
      input.value = drafts.get(keyFor(lastRequest)) || '';
    }
    const clarification = lookup?.kind === 'clarification';
    const composing = lookupStatus === 'composing', retry = lookupStatus === 'error';
    if (clarification && retry && status !== 'error' && lookup.question) input.value = lookup.question;
    status = lookupStatus;
    get('lookup-retry').hidden = !retry || !lastRequest;
    termQuestion = !clarification && lookup?.kind === 'concept' && !lookup.reference && status === 'done'
      && state.segments.some(s => s.status === 'done' && s.id === lastRequest?.segmentId
        && s.source.slice(lastRequest.start, lastRequest.end) === lookup.quote);
    form.hidden = !(clarification || termQuestion) || !state.explainSupported || !lastRequest || status === 'loading';
    input.placeholder = termQuestion ? '问这处原文，不附带释义' : composing ? (lookup.quote ? '这里想问什么？' : '想弄清这一段的哪一点？')
      : lookup?.question && lookup.quote ? '换个对象问时，写出它的名称' : '还有哪里没懂？';
    input.setAttribute('aria-label', termQuestion ? '只就这处英文提问' : composing ? '结合本段原文提问' : '结合本段原文追问');
    form.querySelector('button').textContent = composing || termQuestion ? '提问' : '追问';

    const focus = clarification && lookup.question && lookup.quote;
    get('clarify-focus').hidden = !focus;
    const label = lookup?.originalRange ? '英文' : '译文';
    get('clarify-focus').textContent = focus ? `选中的${label}「${focus}」` : '';
    const prior = lookup?.previousTurn;
    details.hidden = !prior;
    if (details.dataset.turn !== (prior?.id || '')) {
      details.open = false;
      details.dataset.turn = prior?.id || '';
      get('previous-question').textContent = prior?.exchange.question || '';
      window.renderReadingMath(get('previous-answer'), prior?.exchange.answer || '');
    }

    const link = retry ? prior : lookup?.reply;
    get('turn-option').hidden = !link || form.hidden;
    if (replyId !== link?.id) {
      replyId = link?.id;
      option.checked = Boolean(link?.local && (retry || link.enabled));
      const what = retry ? '上次问答' : lookup?.question ? '本次问答' : '这段讲解';
      get('turn-label').textContent = link?.local ? `结合${what}` : `同时发送${what}给所选服务`;
    }
  }

  function focus() {
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'nearest' });
  }
  // Direct children represent the source in order. Each KaTeX fragment
  // stands for one original formula, irrespective of its generated HTML.
  function markOriginal(container, { start, end }) {
    let offset = 0;
    for (const node of [...container.childNodes]) {
      const limit = Number(node.dataset?.sourceEnd) || offset + node.textContent.length;
      if (start < limit && end > offset && !node.hidden) {
        if (node.nodeType === Node.TEXT_NODE) {
          const range = new Range();
          range.setStart(node, Math.max(0, start - offset));
          range.setEnd(node, Math.min(limit, end) - offset);
          const phrase = document.createElement('mark');
          phrase.className = 'original-phrase';
          range.surroundContents(phrase);
        } else node.classList.add('original-math');
      }
      offset = limit;
      if (limit >= end) break;
    }
    return container.querySelector('.original-phrase, .original-math');
  }

  return { begin, render, focus, markOriginal };
};
