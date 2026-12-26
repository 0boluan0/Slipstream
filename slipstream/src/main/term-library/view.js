'use strict';

const byId = (id) => document.getElementById(id);
let cards = [];
let current = null;
let dirty = false;
let links = [];
let saving = false;
let reviewing = false;
const editableFields = ['label', 'meaning', 'context', 'notes'];
let loadSequence = 0;
let deferred = 0;
let downloadUntil = 0;
let checkTimer;
let checkSequence = 0;

function message(text = '', needsDownload = false, conflict = false) {
  byId('message').textContent = text;
  byId('message').hidden = !text;
  byId('message').toggleAttribute('data-waiting', needsDownload);
  byId('discard').hidden = !text || !dirty || needsDownload;
  byId('recovery-actions').hidden = byId('discard').hidden;
  byId('compare-card').hidden = !conflict;
}
async function act(action, payload) {
  try {
    const result = await window.termLibrary.act(action, payload);
    if (result?.error) {
      message(result.error, result.deferred, result.conflict);
      if (result.deferred && action === 'edit') void checkAvailable(false);
      return null;
    }
    return result;
  } catch { message('暂时无法读取本地卡片，请重试。'); return null; }
}
function markDirty() {
  loadSequence += 1;
  dirty = true;
  byId('save').disabled = saving || reviewing;
  byId('edit-status').textContent = '有未保存的修改';
}
function setEditing(editing) {
  byId('card').classList.toggle('read-mode', !editing);
  byId('edit').textContent = editing ? '结束编辑' : '编辑卡片';
  for (const field of editableFields) {
    window.renderReadingMath(byId(`${field}-reading`), current?.[field] || '');
  }
  byId('note-entry').hidden = editing || Boolean(current?.notes);
}
function renderList() {
  const query = byId('search').value.trim().toLowerCase();
  const filtered = cards.filter((card) => [card.term, card.label, card.meaning, card.context, card.notes]
    .some((value) => value.toLowerCase().includes(query)));
  byId('count').textContent = (deferred ? '本机 ' : '') + cards.length;
  byId('matches').hidden = !query;
  byId('matches').textContent = filtered.length ? `找到 ${filtered.length} 张，按回车打开第一张` : '没有匹配的卡片';
  byId('card-list').replaceChildren();
  for (const card of filtered) {
    const button = document.createElement('button');
    button.className = 'card-item';
    button.setAttribute('aria-current', String(current?.id === card.id));
    const term = document.createElement('strong');
    term.lang = 'en';
    term.textContent = card.term;
    const label = document.createElement('span');
    label.textContent = card.label || card.meaning.slice(0, 35);
    button.append(term, label);
    button.onclick = () => selectCard(card.id);
    byId('card-list').append(button);
  }
  if (!filtered.length) {
    if (query) return;
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = deferred ? '等待卡片下载。' : '还没有保存的卡片。';
    byId('card-list').append(empty);
  }
}
function renderConnections() {
  const related = cards.filter((card) => links.includes(card.id) || card.links.includes(current.id));
  byId('connections').replaceChildren();
  for (const card of related) {
    const button = document.createElement('button');
    button.textContent = card.label ? `${card.label} · ${card.term}` : card.term;
    button.onclick = () => selectCard(card.id);
    byId('connections').append(button);
  }
  byId('connect').replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = '选择另一个概念…';
  byId('connect').append(placeholder);
  for (const card of cards.filter((entry) => entry.id !== current.id && !related.includes(entry))) {
    const option = document.createElement('option');
    option.value = card.id;
    option.textContent = card.label ? `${card.label} · ${card.term}` : card.term;
    byId('connect').append(option);
  }
  byId('add-link').disabled = byId('connect').options.length <= 1;
}
function renderSource({ source, term, selectionRange }) {
  // Using fresh nodes matters when two cards share a source but refer to
  // different words or occurrences. Never derive offsets from KaTeX text.
  const text = document.createElement('div');
  window.renderReadingMath(text, source);
  const start = source.indexOf(term);
  if (selectionRange) window.markReadingRange(text, selectionRange);
  else if (term && start >= 0 && start === source.lastIndexOf(term)) {
    window.markReadingRange(text, { start, end: start + term.length });
  }
  byId('source').replaceChildren(text);
}
function selectCard(id) {
  loadSequence += 1;
  if (dirty) { message('先保存当前修改，再切换卡片。'); return; }
  current = cards.find((card) => card.id === id) || cards[0] || null;
  byId('empty').hidden = Boolean(current) || deferred > 0;
  byId('pending-empty').hidden = Boolean(current) || !deferred;
  byId('card').hidden = !current;
  renderList();
  const active = byId('card-list').querySelector('[aria-current="true"]');
  if (active) active.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
  if (!current) return;
  window.renderReadingMath(byId('term'), current.term);
  byId('card-kind').textContent = current.kind === 'concept' ? '概念卡片' : '词句翻译卡片';
  byId('date').textContent = `${new Date(current.created).toLocaleDateString('zh-CN')} 保存`;
  for (const field of editableFields) byId(field).value = current[field];
  renderSource(current);
  links = [...current.links];
  renderConnections();
  byId('save').disabled = true;
  byId('edit-status').textContent = '已保存在本地';
  setEditing(false);
  const main = document.querySelector('main');
  main.scrollTop = 0;
  if (getComputedStyle(main).overflowY === 'visible') {
    main.scrollIntoView({ block: 'start', container: 'nearest' });
  }
}
function showAvailability(count, failed = false) {
  deferred = count || 0;
  byId('pending-cards').hidden = !deferred;
  if (!deferred) {
    downloadUntil = 0;
    clearTimeout(checkTimer);
    if (byId('message').hasAttribute('data-waiting')) message();
    return;
  }
  const waiting = downloadUntil > Date.now();
  byId('availability').textContent = `还有 ${deferred} 张卡片未下载。` + (failed
    ? '暂时无法取回，请检查网络或打开本地文件夹。'
    : waiting ? '已请求下载，可以继续阅读。' : cards.length ? '已在本机的卡片可以照常使用。' : '下载后可以查看和编辑。');
  byId('download-cards').disabled = waiting;
  byId('download-cards').textContent = waiting ? '正在等待…' : '下载到本机';
}

// Poll metadata only after an explicit request. Loading the newly available
// list must not replace an editor, its links, or its original disk revision.
async function checkAvailable(download, delay = 1000) {
  clearTimeout(checkTimer);
  const sequence = ++checkSequence;
  byId('download-cards').disabled = true;
  const result = await act(download ? 'download' : 'availability');
  if (sequence !== checkSequence) return;
  if (!result) {
    downloadUntil = 0;
    showAvailability(deferred, true);
    return;
  }
  if (download && result.requested) downloadUntil = Date.now() + 240000;
  if (result.deferred !== deferred) await load(undefined, true);
  if (sequence !== checkSequence) return;
  const waiting = Date.now() < downloadUntil;
  showAvailability(deferred, !waiting && (download || downloadUntil > 0));
  if (deferred && waiting) {
    checkTimer = setTimeout(() => checkAvailable(false, Math.min(delay * 2, 10000)), delay);
  }
}

async function load(id, background = false) {
  const sequence = ++loadSequence;
  if (dirty && !background) { message('有未保存的修改。先保存，再重新载入卡片。'); return; }
  const section = byId('library-access');
  const initial = !section.hidden;
  if (initial) window.renderFolderState(section, 'opening', '卡片盒');
  let result;
  try { result = await window.termLibrary.act('list'); }
  catch {
    result = { error: '暂时无法读取本地卡片，请重试。' };
  }
  if (sequence !== loadSequence) return;
  if (!result || result.error || (!result.cards.length && result.unreadable && !result.deferred)) {
    if (initial) window.renderFolderState(section, result?.issue || 'error', '卡片盒');
    else message(result?.error || '暂时无法读取本地卡片，已保留上次的内容。请检查原文件后重试。');
    return;
  }
  window.renderFolderState(section);
  document.querySelector('.workspace').hidden = false;
  cards = result.cards;
  showAvailability(result.deferred);
  if (background && current && (saving || dirty || !byId('card').classList.contains('read-mode')
      || cards.some(card => card.id === current.id && card.revision === current.revision))) {
    const link = byId('connect').value;
    renderList();
    renderConnections();
    if (link) byId('connect').value = link;
    return;
  }
  message(result.unreadable ? `${result.unreadable} 个 Markdown 文件无法读取。原文件已保留，可在本地文件夹检查。` : '');
  selectCard(id || current?.id || result.selectedId);
}
function draft() {
  const values = Object.fromEntries(editableFields.map(field => [field, byId(field).value]));
  return { ...values, links: [...links] };
}
function hasChanges(snapshot) {
  return editableFields.some(field => byId(field).value !== snapshot[field])
    || JSON.stringify(links) !== JSON.stringify(snapshot.links);
}
byId('compare-card').onclick = async () => {
  if (!current || !dirty || reviewing || saving) return;
  const original = current;
  reviewing = true;
  byId('save').disabled = byId('discard').disabled = byId('compare-card').disabled = true;
  try {
    const snapshot = await act('list');
    if (!snapshot || original !== current || !dirty) return;
    const latest = snapshot.cards.find(card => card.id === original.id);
    if (!latest) {
      message('暂时找不到这张卡片。请检查原文件，你的输入还在。', snapshot.deferred);
      if (snapshot.deferred) void checkAvailable(false);
      return;
    }
    if (['source', 'term', 'kind'].some(field => latest[field] !== original[field])
        || JSON.stringify(latest.selectionRange) !== JSON.stringify(original.selectionRange)) {
      message('原文或选区在别处改过，无法安全合并。请先复制要保留的输入，再重新载入。');
      return;
    }
    const merged = await window.reviewCardChanges(original, draft(), latest);
    if (!merged || current !== original) return;
    loadSequence++;
    current = latest;
    cards = snapshot.cards;
    for (const field of editableFields) byId(field).value = merged[field];
    links = merged.links;
    dirty = hasChanges(latest);
    setEditing(dirty);
    renderConnections();
    renderList();
    message();
    byId('edit-status').textContent = dirty ? '已合并到草稿，请检查后保存' : '已保存在本地';
  } finally {
    reviewing = false;
    byId('save').disabled = !dirty;
    byId('discard').disabled = byId('compare-card').disabled = false;
  }
};
for (const field of editableFields) byId(field).oninput = markDirty;
byId('search').oninput = renderList;
function focusSearch() {
  document.querySelector('.workspace').scrollTop = 0;
  byId('search').focus();
  byId('search').select();
}
byId('back-list').onclick = focusSearch;
byId('note-entry').onclick = () => {
  setEditing(true);
  byId('notes').focus();
};
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey || byId('card-review').open) return;
  if (event.metaKey || event.ctrlKey) {
    if (event.key.toLowerCase() === 'f') {
      event.preventDefault();
      focusSearch();
    } else if (event.key.toLowerCase() === 's' && !byId('save').disabled) {
      event.preventDefault();
      byId('save').click();
    }
    return;
  }
  if (event.target === byId('search') && event.key === 'Enter') {
    event.preventDefault();
    const first = byId('card-list').querySelector('button');
    if (!first) return;
    first.click();
    if (!dirty) byId('term').focus({ preventScroll: true });
  }
});
byId('refresh').onclick = () => load();
byId('download-cards').onclick = () => checkAvailable(true);
byId('discard').onclick = () => { dirty = false; byId('save').disabled = true; load(); };
byId('folder').onclick = () => act('open-folder');
byId('reveal').onclick = () => current && act('reveal-file', { id: current.id });
byId('edit').onclick = () => {
  if (dirty) { message('先保存修改，再结束编辑。'); return; }
  setEditing(byId('card').classList.contains('read-mode'));
};
byId('add-link').onclick = () => {
  if (!byId('connect').value) return;
  links.push(byId('connect').value);
  setEditing(true);
  markDirty();
  renderConnections();
};
byId('save').onclick = async () => {
  if (!current || saving || reviewing || !dirty) return;
  saving = true;
  byId('save').disabled = true;
  byId('discard').disabled = true;
  const changes = draft();
  const result = await act('edit', { id: current.id, changes, revision: current.revision });
  saving = false;
  byId('discard').disabled = false;
  if (!result) { byId('save').disabled = false; return; }
  // Preserve edits typed while the disk write was in progress.
  current = result.card;
  cards = cards.map((card) => card.id === current.id ? current : card);
  dirty = hasChanges(changes);
  byId('save').disabled = !dirty;
  byId('edit-status').textContent = dirty ? '有未保存的修改' : '已保存在本地';
  message();
  renderList();
  if (!dirty) setEditing(false);
};
window.onbeforeunload = () => dirty ? false : undefined;
byId('library-retry').onclick = () => load();
window.termLibrary.onRefresh((id) => load(id));
load();
