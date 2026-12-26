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
  const keyFor = request => request && ['translation', 'paragraph'].includes(request.target)
    ? JSON.stringify([request.target, request.segmentId, request.start, request.end]) : null;
  let lastRequest, status, replyId;

  function begin(selection) {
    if (selection.compose && !form.hidden && keyFor(selection) === keyFor(lastRequest)
      && (lastRequest.question || status === 'composing')) {
      input.focus();
      return false;
    }
    const request = { ...selection };
    delete request.compose;
    delete request.replyTo;
    lastRequest = request;
    const key = keyFor(request);
    if (request.question) drafts.delete(key);
    input.value = drafts.get(key) || '';
    return true;
  }

  function submit(question) {
    if (!lastRequest || status === 'loading') return;
    const attach = question && replyId && !get('turn-option').hidden && option.checked;
    return requestLookup({ ...lastRequest, ...(question ? { question } : {}), ...(attach ? { replyTo: replyId } : {}) });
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

  function render(state, previous) {
    if (state.revision !== previous?.revision) drafts.clear();
    const { lookup, lookupStatus } = state;
    if (!lookup && (previous?.lookup || previous?.revision !== state.revision)) {
      lastRequest = null;
      input.value = '';
    } else if (state.rendererRestored && !previous) {
      lastRequest = state.resumeLookup || null;
    }
    const clarification = lookup?.kind === 'clarification';
    const composing = lookupStatus === 'composing', retry = lookupStatus === 'error';
    if (clarification && retry && status !== 'error' && lookup.question) input.value = lookup.question;
    status = lookupStatus;
    get('lookup-retry').hidden = !retry || !lastRequest;
    form.hidden = !clarification || !state.explainSupported || !lastRequest || status === 'loading';
    input.placeholder = composing ? (lookup.quote ? '这里想问什么？' : '想弄清这一段的哪一点？')
      : lookup?.question && lookup.quote ? '换个对象问时，写出它的名称' : '还有哪里没懂？';
    input.setAttribute('aria-label', composing ? '结合本段原文提问' : '结合本段原文追问');
    form.querySelector('button').textContent = composing ? '提问' : '追问';

    const focus = clarification && lookup.question && lookup.quote;
    get('clarify-focus').hidden = !focus;
    get('clarify-focus').textContent = focus ? `选中的译文「${focus}」` : '';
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
  return { begin, render, focus };
};
