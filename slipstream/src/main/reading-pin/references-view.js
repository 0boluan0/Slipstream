'use strict';

window.readingReferences = (() => {
  const $ = (id) => document.getElementById(id);
  let act;
  let state;
  let editor = null;
  let returnTo;
  let previousScroll = 0;
  const editFields = ['symbol', 'meaning', 'scope', 'evidence'];
  const field = name => $('reference-' + name);
  let paperId;
  let listKey = '';
  let candidatesKey = '';
  let lookupKey = '';
  let draftToken;
  let resumed = false;
  let busy = false;
  const symbolText = (value) => window.readingMath.mathRanges(value).length ? value
    : /[\\_^α-ωΑ-Ω₀-₉]|^[A-Za-z]$/u.test(value) ? `$${value}$` : value;
  const math = (element, value) => window.renderReadingMath(element, value || '');
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  };
  const button = (label, callback) => {
    const element = node('button', 'text-button', label);
    element.type = 'button';
    element.onclick = callback;
    return element;
  };
  const action = (name, payload = {}) => act(name, { paperId: state.paperId, ...payload });

  function editConflict() {
    if (!editor?.paperId || state.references.availability) return '';
    if (editor.paperId !== state.paperId) return '原来的阅读已不可用。可以先复制这里的草稿。';
    if (!editor.id) return '';
    const current = state.references.paper?.entries.find(entry => entry.id === editor.id);
    if (current?.revision === editor.revision) return '';
    const detail = current ? `已有定义在别处更新了。\n${current.symbol} · ${current.meaning}` : '原来的定义已在别处移除。';
    return detail + '\n可以另存这份草稿，保留原有改动。';
  }

  function renderAvailability() {
    const status = state.references.availability;
    const pending = ['deferred', 'requested', 'retry'].includes(status);
    const waiting = status === 'requested';
    const box = $('pending-references');
    const anchor = editor ? $('reference-newer') : $('reference-welcome');
    const section = $('reference-access');
    if (section.parentElement !== anchor.parentElement) anchor.before(section);
    const issue = state.referenceOnly && ['opening', 'denied', 'waiting', 'error'].includes(status);
    window.renderFolderState(section, issue && status, '本文速查');
    if (box.nextElementSibling !== anchor) anchor.before(box);
    const wasHidden = box.hidden;
    box.hidden = !pending || !state.referenceOnly;
    $('reference-availability').textContent = !pending ? '' : (waiting ? '正在等待云盘下载本文速查。'
      : status === 'retry' ? '本文速查还没到本机，请检查网络和云盘同步。'
        : '本文速查还在云端。') + (editor ? '输入已保留，下载后再点「留下」。' : '下载完成后会自动显示。');
    $('download-references').disabled = waiting;
    $('download-references').textContent = waiting ? '正在等待…' : '下载到本机';
    const conflict = editConflict();
    const missingPaper = editor?.paperId && editor.paperId !== state.paperId;
    $('reference-newer').textContent = conflict;
    $('reference-newer').hidden = !conflict;
    $('reference-editor-save').disabled = busy || Boolean(status || missingPaper);
    $('reference-editor-save').textContent = conflict && !missingPaper ? '另存一条' : '留下';
    if (editor && wasHidden && !box.hidden) {
      // The IPC reply and the window update can arrive in either order.
      requestAnimationFrame(() => {
        if (editor && !box.hidden) box.scrollIntoView({ block: 'center' });
      });
    }
    return pending;
  }

  function syncEditor(metadata) {
    const values = Object.fromEntries(editFields.map(name => [name, field(name).value]));
    return act('reference-edit', { ...metadata, values, details: $('reference-editor-details').open });
  }
  function validateLength() {
    const issues = [];
    for (const [name, label] of [['symbol', '符号或名称'], ['evidence', '原文依据']]) {
      const input = field(name);
      const message = input.value.length > input.maxLength
        ? `请将${label}缩短到 ${input.maxLength} 个字符以内。` : '';
      if (message) issues.push(message);
      input.setCustomValidity(message);
    }
    $('reference-edit-length').hidden = !issues.length;
    $('reference-edit-length').textContent = issues.join('');
    if (field('evidence').validity.customError) $('reference-editor-details').open = true;
  }
  function openEditor(entry = {}, resume = false) {
    if (editor || busy) return;
    previousScroll = $('scroll-area').scrollTop;
    returnTo = document.activeElement;
    editor = { ...entry, paperId: resume ? entry.paperId : state.paperId };
    $('reference-content').hidden = true;
    $('paper-manage').hidden = true;
    $('paper-select').disabled = true;
    $('reference-editor').hidden = false;
    $('reference-editor-actions').hidden = false;
    if (!resume && !state.references.availability) $('reference-notice').hidden = true;
    $('reference-refresh').hidden = $('reference-notice').hidden;
    $('reference-editor-title').textContent = entry.id ? '修改本文定义'
      : !editor.paperId && !state.references.availability ? '新建速查并记入' : '记入本文速查';
    const fields = resume ? entry.values : entry;
    for (const name of editFields) field(name).value = fields[name] || '';
    $('reference-editor-details').open = resume ? entry.details : Boolean(entry.evidence || entry.scope);
    validateLength();
    if (!resume) syncEditor({ id: entry.id, revision: entry.revision, source: entry.source });
    previewEditor();
    renderAvailability();
    $('scroll-area').scrollTop = 0;
    field(fields.symbol && field('symbol').validity.valid ? 'meaning' : 'symbol').focus();
  }
  function previewEditor() {
    const symbol = symbolText(field('symbol').value.trim());
    const meaning = field('meaning').value.trim();
    const preview = $('reference-editor-preview');
    preview.hidden = !meaning || !(window.readingMath.mathRanges(symbol).length || window.readingMath.mathRanges(meaning).length);
    if (!preview.hidden) math(preview, [symbol, meaning].filter(Boolean).join('   '));
  }
  function finishEditor() {
    editor = null;
    $('reference-editor').hidden = true;
    $('reference-editor-actions').hidden = true;
    $('reference-refresh').hidden = !state.paperId && $('reference-notice').hidden;
    for (const name of editFields) field(name).value = '';
    $('reference-editor-preview').replaceChildren();
    $('reference-content').hidden = false;
    $('paper-manage').hidden = !state.paperId;
    $('paper-select').disabled = Boolean(state.references.availability);
    renderAvailability();
    const target = returnTo?.isConnected && returnTo !== document.body ? returnTo
      : state.paperId ? $('reference-search') : $('paper-create');
    target.focus({ preventScroll: true });
    $('scroll-area').scrollTop = previousScroll;
    if (target !== $('reference-search')) target.scrollIntoView({ block: 'nearest' });
    returnTo = null;
  }
  async function closeEditor() {
    if (!editor || busy) return;
    busy = true;
    try {
      if (await act('reference-cancel')) finishEditor();
    } finally { busy = false; renderAvailability(); }
  }

  function entryNode(entry, candidate = false, lookup = false) {
    const item = node('article', 'reference-entry');
    item.dataset.referenceId = entry.id || '';
    const heading = node('div', 'reference-entry-heading');
    const symbol = node('span', 'reference-symbol');
    math(symbol, symbolText(entry.symbol));
    if (!lookup) heading.append(symbol);
    if (entry.scope) heading.append(node('span', 'reference-badge', entry.scope));
    if (entry.sameSymbolCount > 1) heading.append(node('span', 'reference-badge reference-conflict', `${entry.sameSymbolCount} 处定义`));
    if (entry.origin === 'manual') heading.append(node('span', 'reference-badge', '手记'));
    if (entry.pending) heading.append(node('span', 'reference-badge', '本段提取 · 待核对'));
    const meaning = node('div', 'reference-entry-meaning');
    math(meaning, entry.meaning);
    if (heading.childNodes.length) item.append(heading);
    item.append(meaning);
    if (entry.evidence) {
      const evidence = node('details', 'reading-disclosure');
      evidence.append(node('summary', '', '原文依据'));
      const quote = node('blockquote');
      math(quote, entry.evidence);
      evidence.append(quote);
      item.append(evidence);
    }
    if (!lookup) {
      const actions = node('div', 'reference-actions');
      if (candidate) actions.append(button('留下', async () => {
        if (busy) return;
        busy = true;
        try { await action('reference-accept', { key: entry.key }); } finally { busy = false; renderAvailability(); }
      }));
      actions.append(button(candidate ? '修改后留下' : '修改', () => openEditor(entry)));
      if (!candidate) {
        actions.append(button('复制', () => action('reference-copy', { id: entry.id })));
        actions.append(button('移除', () => {
          const confirm = button('确认移除', () => action('reference-remove', { id: entry.id, revision: entry.revision }));
          const cancel = button('保留', () => { listKey = ''; render(state); });
          actions.replaceChildren(confirm, cancel);
        }));
      }
      heading.after(actions);
    }
    if (lookup && entry.pending) item.append(button('留在本文', () => action('reference-accept', { key: entry.key })));
    return item;
  }

  function render(next) {
    state = next;
    const references = state.references;
    const enabled = Boolean(references?.enabled);
    const only = state.referenceOnly;
    const tools = $('document-panel');
    const menu = enabled && !only;
    const library = $('library');
    // Keep the paper selector in the dedicated reference window. In a
    // reading card, surface the current document without a second toolbar.
    document.body.classList.toggle('reference-only', Boolean(only));
    if (only && tools.hasAttribute('popover')) tools.removeAttribute('popover');
    if (!only && !tools.hasAttribute('popover')) tools.popover = 'auto';
    if (menu && library.parentElement !== tools) tools.append(library);
    if (!menu && library.parentElement === tools) $('documents').after(library);
    if (!menu && tools.matches(':popover-open')) tools.hidePopover();
    $('documents').hidden = !menu;
    $('paper-bar').hidden = !enabled;
    if (!enabled) return;
    const paper = references.paper;
    $('paper-manage').hidden = !only || !paper || Boolean(editor);
    $('paper-bar').hidden = only && !references.papers.length && !paper;
    $('paper-select').labels[0].textContent = only ? '切换阅读' : '这张卡片所属的阅读';
    $('paper-select').labels[0].classList.toggle('sr-only', Boolean(only));
    $('documents').firstElementChild.textContent = paper?.title || '速查与卡片';
    $('documents').title = [paper?.title, '切换阅读、本文速查和卡片盒'].filter(Boolean).join(' · ');
    const optionsKey = JSON.stringify(references.papers);
    if ($('paper-select').dataset.options !== optionsKey) {
      $('paper-select').dataset.options = optionsKey;
      $('paper-select').replaceChildren(new Option('临时阅读', ''));
      for (const item of references.papers) $('paper-select').add(new Option(item.title, item.id));
      $('paper-select').add(new Option('＋ 新建阅读', '__new__'));
    }
    $('paper-select').value = paper?.id || '';
    // The selector already shows the temporary state. Only a real change
    // or failure needs a message in front of the reading itself.
    const hint = !paper && !only && references.firstCapture && references.notice;
    $('paper-select').title = paper?.title || hint || '临时阅读';
    if (hint) $('paper-select').setAttribute('aria-describedby', 'reference-notice');
    else $('paper-select').removeAttribute('aria-describedby');
    const pending = renderAvailability();
    $('paper-select').disabled = Boolean(editor || references.availability);
    $('open-references').hidden = only;
    $('open-references').textContent = pending ? '本文速查 · 待下载' : paper ? `本文速查 · ${paper.entries.length}` : '本文速查';
    $('reference-content').hidden = !only || Boolean(editor);
    const announceEdit = editor && references.editNotice && $('reference-edit-notice').hidden;
    $('reference-edit-notice').textContent = references.editNotice || '';
    $('reference-edit-notice').hidden = !references.editNotice;
    if (announceEdit) $('reference-edit-notice').scrollIntoView({ block: 'nearest' });
    $('reference-welcome').hidden = Boolean(paper || references.availability);
    $('reference-paper-tools').hidden = !paper;
    if (paperId !== state.paperId) {
      paperId = state.paperId;
      if (!editor) $('reference-editor').hidden = true;
      $('paper-title').value = paper?.title || '';
      $('reference-search').value = '';
      setManagement(false);
      if (only && !editor) $('scroll-area').scrollTop = 0;
      listKey = '';
    }
    if ($('paper-management').hidden) $('paper-title').value = paper?.title || '';
    $('reference-notice').textContent = references.notice || '';
    const showingAccess = !$('reference-access').hidden;
    $('reference-notice').hidden = showingAccess || Boolean(hint) || !references.notice;
    $('reference-refresh').hidden = showingAccess || Boolean(hint) || (!references.notice && (!only || !paper || Boolean(editor)));
    $('paper-undo').hidden = !references.undoAvailable;
    // A headword has no surrounding definitions. Keep the paper index,
    // including pending items from other cards, accessible in the footer.
    const headword = !only && window.readingEntry.onCard(state);
    $('reference-extract').hidden = only || headword || !paper || !['done', 'partial'].includes(state.phase) || !state.explainSupported;
    $('reference-extract').disabled = references.status === 'loading';
    $('reference-extract').textContent = references.status === 'loading' ? '正在查找定义…' : '整理这段的符号定义';
    const candidates = references.candidates || [];
    const rawQuery = $('reference-search').value.trim();
    const matches = (entry) => window.readingNotation.matchesReferenceSearch(entry, rawQuery);
    const visibleCandidates = candidates.filter(matches);
    $('reference-offer').hidden = only || headword || !candidates.length;
    $('reference-offer-text').textContent = `找到 ${candidates.length} 条本文定义`;
    $('reference-candidates').hidden = !only || !visibleCandidates.length;
    $('reference-accept-all').hidden = Boolean(rawQuery);
    const newCandidatesKey = JSON.stringify([state.paperId, visibleCandidates]);
    if (newCandidatesKey !== candidatesKey) {
      candidatesKey = newCandidatesKey;
      $('candidate-heading').textContent = `原文中的定义 · ${visibleCandidates.length}`;
      $('candidate-entries').replaceChildren(...visibleCandidates.map((entry) => entryNode(entry, true)));
    }
    const entries = (paper?.entries || []).filter(matches);
    const newListKey = JSON.stringify([state.paperId, entries, rawQuery]);
    if (newListKey !== listKey) {
      listKey = newListKey;
      $('reference-entries').replaceChildren(...entries.map((entry) => entryNode(entry)));
    }
    $('reference-empty').hidden = entries.length > 0 || visibleCandidates.length > 0;
    $('reference-empty').textContent = rawQuery ? '没有匹配的定义。试试符号本身或含义中的几个字。'
      : '还没有定义。可以点「记一条」，也可以从阅读卡片里留下符号和原文。';
    if (references.resumeEdit && only && !resumed && !editor) {
      resumed = true;
      openEditor(references.resumeEdit, true);
    } else if (!showingAccess && references.draft && references.draft.token !== draftToken && only) {
      draftToken = references.draft.token;
      openEditor(references.draft);
    }
    const lookup = state.lookup;
    $('reference-from-lookup').hidden = only || !lookup || lookup.kind === 'clarification' || (lookup.reference && lookup.definitions?.length > 0);
    const newLookupKey = JSON.stringify(lookup?.reference ? lookup : null);
    if (newLookupKey !== lookupKey) {
      lookupKey = newLookupKey;
      $('lookup-references').replaceChildren();
      if (lookup?.reference) {
        const definitions = lookup.definitions || [];
        if (!definitions.length) $('lookup-references').append(node('p', 'muted', '本文尚未留下这个符号的定义。可以截取定义所在段落，或手动记下。'));
        const savedCount = definitions.filter((entry) => !entry.pending).length;
        const pendingCount = definitions.length - savedCount;
        if (savedCount > 1) $('lookup-references').append(node('p', 'muted', '这个符号有多处已保存的定义，请结合适用位置和原文核对。'));
        else if (savedCount && pendingCount) $('lookup-references').append(node('p', 'muted', '已保存的定义在前；本段另有待核对的候选。'));
        else if (pendingCount > 1) $('lookup-references').append(node('p', 'muted', '本段找到多条候选定义，留下前请核对原文。'));
        $('lookup-references').append(...definitions.map((entry) => entryNode(entry, false, true)));
      }
    }
    if (only) {
      for (const id of ['review', 'reading-content', 'original', 'recovery', 'formula-tools', 'selection-bar', 'lookup-panel']) $(id).hidden = true;
      $('card-label').textContent = state.collapsed ? '双击展开' : '本文速查';
      $('status').textContent = showingAccess ? '本机文稿' : pending ? '本文速查待下载' : paper ? `${paper.entries.length} 条 · 本机保存` : '按文章分开保存';
    }
  }

  function setManagement(open) {
    $('paper-management').hidden = !open;
    $('paper-manage').setAttribute('aria-expanded', String(open));
    $('paper-manage').textContent = open ? '收起' : '管理';
    $('paper-delete-confirm').hidden = true;
    $('paper-title').value = state.references.paper?.title || '';
    if (open) {
      $('scroll-area').scrollTop = 0;
      $('paper-title').focus();
      $('paper-title').select();
    }
  }

  function init(performAction) {
    act = performAction;
    $('reference-save-hint').textContent = window.readingPin.questionShortcut + ' 留下';
    $('reading-content').after($('reference-offer'), $('reference-extract'));
    $('paper-select').onchange = async () => {
      const value = $('paper-select').value;
      if ($('document-panel').matches(':popover-open')) $('document-panel').hidePopover();
      if (value === '__new__') {
        if (await action('paper-create')) await action('reference-open');
      } else await action('paper-select', { paperId: value || null });
    };
    $('paper-create').onclick = () => action('paper-create');
    for (const id of ['open-references', 'reference-offer-open']) $(id).onclick = () => action('reference-open');
    $('reference-from-lookup').onclick = () => action('reference-draft');
    $('reference-extract').onclick = () => action('reference-extract');
    $('reference-refresh').onclick = () => action('reference-refresh');
    $('reference-retry').onclick = () => action('reference-refresh');
    $('download-references').onclick = async () => {
      $('download-references').disabled = true;
      try { await action('reference-download'); }
      finally { $('download-references').disabled = state.references.availability === 'requested'; }
    };
    $('reference-new').onclick = () => openEditor();
    $('reference-search').oninput = () => render(state);
    $('paper-manage').onclick = () => setManagement($('paper-management').hidden);
    $('paper-rename').onclick = async () => {
      const name = $('paper-title');
      if (!name.value.trim()) { name.focus(); return; }
      const id = state.paperId;
      const title = name.value;
      if (await action('paper-rename', { title }) && state.paperId === id && name.value === title) {
        setManagement(false);
        $('paper-manage').focus();
      }
    };
    $('paper-title').onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        $('paper-rename').click();
      }
    };
    $('paper-delete').onclick = () => { $('paper-delete-confirm').hidden = false; $('paper-delete-cancel').focus(); };
    $('paper-delete-cancel').onclick = () => { $('paper-delete-confirm').hidden = true; $('paper-delete').focus(); };
    $('paper-delete-confirmed').onclick = () => action('paper-remove', { confirm: true });
    $('paper-undo').onclick = () => action('paper-undo');
    $('reference-accept-all').onclick = async () => {
      if (busy) return;
      busy = true;
      $('reference-accept-all').disabled = true;
      const capturedPaperId = state.paperId;
      const candidates = [...state.references.candidates];
      try {
        for (const entry of candidates) {
          if (state.paperId !== capturedPaperId || !await action('reference-accept', { key: entry.key })) break;
        }
      } finally { busy = false; $('reference-accept-all').disabled = false; renderAvailability(); }
    };
    $('reference-editor-cancel').onclick = closeEditor;
    $('reference-editor-details').querySelector('summary').onclick = (event) => event.stopPropagation();
    field('evidence').oninvalid = () => { $('reference-editor-details').open = true; };
    for (const name of editFields) field(name).oninput = () => {
      if (!editor || busy) return;
      if (name === 'symbol' || name === 'evidence') validateLength();
      if (name === 'symbol' || name === 'meaning') previewEditor();
      syncEditor();
    };
    $('reference-editor').onsubmit = async (event) => {
      event.preventDefault();
      if (!editor || busy || $('reference-editor-save').disabled) return;
      busy = true;
      $('reference-editor-save').disabled = true;
      $('reference-editor-cancel').disabled = true;
      for (const name of editFields) field(name).readOnly = true;
      const draft = editor;
      const evidence = $('reference-evidence').value.trim();
      try {
        if (!draft.paperId && !draft.id && state.paperId) draft.paperId = state.paperId;
        if (!draft.paperId) {
          const result = await action('paper-create');
          if (!result) return;
          draft.paperId = state.paperId;
        }
        const result = await action('reference-save', { paperId: draft.paperId,
          id: editConflict() ? undefined : draft.id, revision: draft.revision,
          entry: { symbol: $('reference-symbol').value.trim(), meaning: $('reference-meaning').value.trim(),
            scope: $('reference-scope').value.trim(), evidence, source: draft.source || evidence, origin: 'manual' } });
        if (result) finishEditor();
        else if ($('pending-references').hidden && !$('reference-notice').hidden) $('reference-notice').scrollIntoView({ block: 'nearest' });
      } finally {
        busy = false;
        $('reference-editor-cancel').disabled = false;
        for (const name of editFields) field(name).readOnly = false;
        renderAvailability();
      }
    };
  }
  function handleKey(event) {
    if (!state?.referenceOnly || event.altKey || event.shiftKey) return false;
    const command = event.metaKey || event.ctrlKey;
    const search = $('reference-search');
    if (command && editor && ['s', 'enter'].includes(event.key.toLowerCase())) {
      if (!busy) $('reference-editor').requestSubmit();
    } else if (command && !editor && state.paperId && event.key.toLowerCase() === 'f') {
      search.focus();
      search.select();
    } else if (event.key === 'Escape' && editor) closeEditor();
    else if (event.key === 'Escape' && !$('paper-delete-confirm').hidden) $('paper-delete-cancel').click();
    else if (event.key === 'Escape' && !$('paper-management').hidden) {
      setManagement(false);
      $('paper-manage').focus();
    } else if (event.key === 'Escape' && search.value) {
      search.value = '';
      render(state);
      search.focus();
    } else return false;
    return true;
  }
  return { init, render, symbolText, handleKey };
})();
