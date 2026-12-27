import {
  centerImage, cropDescription, cropHandles, cropHint, cropKey, imageFocus, middleCrop,
  revealCrop, startCrop, trackCrop, zoomFactors,
} from '../../shared/image-selection.mjs';
import { suggestFromPicture } from './ink-region.mjs';

const element = name => document.getElementById('crop-' + name);
const dialog = element('dialog'), picture = element('image'), viewport = element('scroll');
const submit = element('submit'), cancel = element('cancel'), zoom = element('zoom');
const fit = element('fit'), shrink = element('shrink');
const box = element('box'), fields = [...element('exact').querySelectorAll('input')];
const errors = {
  'formula-recheck-failed': '这次没能读清公式。请取消后重选，或手动修改。',
  'handwriting-unavailable': '手写识别包不可用。请先检查本机阅读设置。',
  'reading-destination-changed': '处理方式或原图有变化。请取消后重新打开，确认处理位置。',
  'reading-card-limit': '请先关闭几张不用的阅读卡片，再试一次。',
  'reading-capture-pending': '请先结束屏幕框选。',
  'reading-invalid-crop': '请在原图内框出一小块，宽和高各至少 6 像素。',
  'reading-busy': '还有其他操作正在进行，请稍后再试。',
};
const failure = '这次没能打开选区。请取消后再试。';
const act = (action, payload) => window.readingPin.act(action, payload);
const discard = ticket => act('cancel-crop', { ticket }).catch(() => {});
let current;
const help = element('help');
const originalHelp = help.textContent;
const suggestion = element('suggestion');
const manualHelp = '只框这一条公式，留全上下标和两侧符号。';
let defaultHelp = originalHelp;
for (const edge of cropHandles) {
  const grip = document.createElement('span');
  grip.className = 'crop-grip';
  grip.dataset.cropHandle = edge;
  box.append(grip);
}

function markPart(part) {
  element('description').textContent = part && current?.region ? cropDescription(current.region) : '';
  if ((box.dataset.keyboard || null) === part) return;
  if (part) {
    box.dataset.keyboard = part;
    help.textContent = cropHint(part);
  } else {
    delete box.dataset.keyboard;
    help.textContent = defaultHelp;
  }
}

box.onfocus = () => {
  if (!current?.drag && box.matches(':focus-visible')) markPart('move');
};
box.onblur = () => markPart(null);

function editFromKeyboard(e) {
  if (!current?.ticket || current.busy || current.drag || (e.shiftKey && e.key === 'Enter')) return false;
  if (e.target === viewport && e.key === 'Enter') {
    if (!current.region) select(middleCrop(viewport, picture, current.size));
    if (!current.region) { message(errors['reading-invalid-crop']); return true; }
    box.focus({ preventScroll: true });
    markPart('move');
  } else if (e.target === box) {
    const next = cropKey(e, current.region, box.dataset.keyboard || 'move', current.size);
    if (!next) return false;
    // A second card requires a proper subregion of the first one.
    if (next.area.width === current.size.width && next.area.height === current.size.height) {
      message('请保留一部分原图在框外。');
      return true;
    }
    select(next.area);
    markPart(next.part);
  } else return false;
  revealCrop(viewport, picture, current.region, box.dataset.keyboard, current.size);
  return true;
}

function message(text = '') {
  element('error').textContent = text;
  element('error').hidden = !text;
}
function sync() {
  const ready = Boolean(current?.ticket && !current.busy);
  submit.disabled = !ready || !current.region || Boolean(current.drag);
  suggestion.hidden = !current?.suggestion;
  suggestion.disabled = !ready || Boolean(current.drag);
  cancel.disabled = Boolean(current?.busy && !current.target);
  fit.disabled = !ready || Boolean(current?.drag);
  zoom.disabled = fit.disabled || current.zoom >= zoomFactors.length - 1;
  shrink.disabled = fit.disabled || !current.zoom;
  for (const input of fields) input.disabled = !ready || Boolean(current?.drag);
  box.tabIndex = ready && !current.drag ? 0 : -1;
}
function select(area, editing = false) {
  const { width, height } = current.size;
  const valid = area && Object.values(area).every(Number.isSafeInteger)
    && area.width >= 6 && area.height >= 6 && area.x >= 0 && area.y >= 0
    && area.x + area.width <= width && area.y + area.height <= height
    && (area.width !== width || area.height !== height);
  current.region = valid ? area : null;
  box.hidden = !valid;
  if (current.suggestion && !current.drag) {
    const proposed = current.suggestion === current.region;
    suggestion.textContent = proposed ? '重画' : '用建议框';
    element('heading').textContent = proposed ? '核对建议框' : '框出这条公式';
    defaultHelp = proposed ? '可拖边调整，留全两端和上下标。' : manualHelp;
    if (!box.dataset.keyboard) help.textContent = defaultHelp;
  }
  if (valid) {
    const { x, y, width: w, height: h } = area;
    Object.assign(box.style, {
      left: `${x / width * 100}%`, top: `${y / height * 100}%`,
      width: `${w / width * 100}%`, height: `${h / height * 100}%`,
    });
    const edges = [-y / h, (x + w - width) / w, (y + h - height) / h, -x / w];
    box.style.setProperty('--outer', edges.map(value => value * 100 + '%').join(' '));
  }
  if (!editing) for (const input of fields) input.value = area?.[input.name] ?? '';
  element('size').setAttribute('aria-live', current.drag || box.dataset.keyboard ? 'off' : 'polite');
  element('size').textContent = valid ? `${area.width} × ${area.height} 像素` : '还未框选';
  if (!current.drag) message(area && !valid ? errors['reading-invalid-crop'] : '');
  sync();
}

window.reselectNoteFormula = (trigger, target) => open(trigger, target);
async function open(trigger, target) {
  if (current || dialog.open) return;
  const revision = target ? target.revision : Number(trigger.dataset.revision);
  const request = current = { trigger, zoom: 0, target };
  defaultHelp = target ? manualHelp : originalHelp;
  help.textContent = defaultHelp;
  element('heading').textContent = target ? '框出这条公式' : '在原图重选';
  submit.textContent = target ? '重认公式' : '只读选区';
  submit.hidden = false;
  cancel.textContent = '取消';
  picture.src = document.getElementById('source-image').src;
  element('exact').open = false;
  element('destination').textContent = '正在确认处理位置…';
  element('size').textContent = '还未框选';
  box.hidden = true;
  markPart(null);
  for (const input of fields) input.value = '';
  message();
  setScale(0);
  sync();
  element('which').hidden = !target;
  if (target) window.renderReadingMath(element('target'), target.before);
  dialog.showModal();
  if (target) window.fitNoteFormulas(element('target'));
  viewport.scrollTo(0, 0);
  dialog.querySelector('.crop-body').scrollTop = 0;
  try {
    const result = await act('prepare-crop', target
      ? { revision, forFormula: true } : { revision, stop: trigger.dataset.stop === 'true' });
    if (current !== request) {
      if (result?.ticket) discard(result.ticket);
      return;
    }
    if (!result?.success) {
      element('destination').textContent = '';
      return message(errors[result?.errorCode] || failure);
    }
    try { await picture.decode(); } catch (error) { discard(result.ticket); throw error; }
    if (current !== request) { discard(result.ticket); return; }
    const width = picture.naturalWidth, height = picture.naturalHeight;
    request.size = { width, height };
    viewport.style.setProperty('--iw', width + 'px');
    viewport.style.setProperty('--aspect', width / height);
    element('pixels').textContent = `原图 ${width} × ${height} 像素。边距从左上角算起。`;
    for (const input of fields) input.max = (['x', 'width'].includes(input.name) ? width : height)
      - (['x', 'y'].includes(input.name) ? 6 : 0);
    request.ticket = result.ticket;
    element('destination').textContent = result.description;
    if (target) request.suggestion = suggestFromPicture(target, picture);
    if (request.suggestion) showSuggestion();
    else sync();
  } catch {
    if (current !== request) return;
    element('destination').textContent = '';
    message(failure);
  }
}
function close() {
  if (!current || (current.busy && !current.target)) return;
  const formula = Boolean(current.target);
  const trigger = current.trigger;
  if (current.ticket) discard(current.ticket);
  current = null;
  picture.removeAttribute('src');
  dialog.close();
  dialog.removeAttribute('data-checking');
  check.hidden = panning.bar.hidden = element('case').hidden = true;
  element('version').textContent = '重认';
  element('letters').textContent = element('change').textContent = '';
  element('change').removeAttribute('aria-label');
  element('which').hidden = true;
  element('target').replaceChildren();
  delete element('target').dataset.mathSource;
  element('sample').removeAttribute('src');
  for (const row of ['before', 'after']) {
    element(row).replaceChildren();
    delete element(row).dataset.mathSource;
  }
  if (formula && !trigger.offsetWidth) document.getElementById('expression-preview').focus();
  else if (!trigger.offsetWidth) document.getElementById('retry').focus();
}
const check = element('check');
const panning = window.createReadingMathControls([check], '重认', null, true);
check.after(panning.bar);
function fitComparison() {
  window.fitNoteFormulas(check);
  panning.refresh();
}
new ResizeObserver(fitComparison).observe(check);
document.fonts.addEventListener('loadingdone', () => { if (!check.hidden) fitComparison(); });

function describeCase(choice, adjusted) {
  const { keep, read, count } = choice;
  element('version').textContent = adjusted ? '调整后' : '重认';
  element('letters').textContent = adjusted
    ? `已预览 ${count} 处 ${read} → ${keep}` : `原稿为 ${keep}，重认有 ${count} 个 ${read}`;
  const name = c => (c === c.toUpperCase() ? '大写 ' : '小写 ') + c;
  element('change').setAttribute('aria-label', adjusted ? `还原为${name(read)}`
    : `预览将 ${count} 个${name(read)}改为${name(keep)}`);
  element('change').textContent = adjusted ? `还原为 ${read}` : `改用 ${keep}`;
}
element('change').onclick = () => {
  if (!current?.choice || submit.disabled) return;
  const { choice, recognized } = current;
  const adjusted = current.patch === recognized;
  current.patch = adjusted ? choice.patch : recognized;
  window.renderReadingMath(element('after'), current.patch.after);
  element('after').scrollLeft = 0;
  describeCase(choice, adjusted);
  fitComparison();
};
function showFormula(result) {
  const { source, start } = current.target;
  const patch = window.inkNote.patch(source, start, result.source);
  submit.disabled = true;
  if (!patch || !result.image?.startsWith('data:image/png;base64,')) {
    return message('没有读出一条完整公式。请取消后重新框选，或手动修改。');
  }
  for (const row of ['before', 'after']) {
    window.renderReadingMath(element(row), patch[row]);
    element(row).scrollLeft = 0;
  }
  dialog.toggleAttribute('data-checking', true);
  element('which').hidden = true;
  check.hidden = false;
  fitComparison();
  element('heading').textContent = '对照公式';
  cancel.textContent = '保留原稿';
  element('sample').src = result.image;
  const broken = element('after').querySelector('.math-fallback') || !element('after').querySelector('.katex');
  if (!patch.same && !broken) {
    current.patch = patch;
    const choice = window.inkNote.caseChoice(source, start, result.source);
    if (choice) {
      current.recognized = patch;
      current.choice = choice;
      describeCase(choice, false);
      element('case').hidden = false;
    }
    submit.textContent = '替换公式';
    submit.disabled = false;
  } else submit.hidden = true;
  element('destination').textContent = broken ? '新公式无法排版，已保留原稿。'
    : patch.same ? '两次读到的公式相同，请再核对原图。' : '只改这一处，回到草稿后还能撤销。';
  dialog.querySelector('.crop-body').scrollTop = 0;
  cancel.focus({ preventScroll: true });
}

async function apply() {
  if (submit.disabled || !current?.region || current.busy) return;
  if (current.patch) {
    if (!current.target.replace(current.patch.next)) {
      submit.disabled = true;
      return message('原稿已变动，请先回到草稿。');
    }
    return close();
  }
  const request = current;
  if (request.target) {
    element('destination').textContent = '正在本机重认公式，按 Esc 可停止…';
    cancel.textContent = '停止';
    cancel.focus({ preventScroll: true });
  }
  current.busy = true;
  sync();
  const { ticket, region } = current;
  let result;
  try { result = await act('apply-crop', { ticket, region }); }
  catch { if (current === request) message(failure); }
  if (current !== request) return;
  current.busy = false;
  if (request.target) {
    suggestion.hidden = true;
    cancel.textContent = '返回草稿';
    element('destination').textContent = '';
    if (!result?.success) {
      if (current.ticket) discard(current.ticket);
      current.ticket = null;
      return message(errors[result?.errorCode] || failure);
    }
    current.ticket = null;
    return showFormula(result);
  }
  if (result?.success) {
    current.ticket = null;
    return close();
  }
  if (!result || result.errorCode === 'reading-destination-changed') {
    discard(ticket);
    current.ticket = null;
    element('destination').textContent = '';
  }
  message(errors[result?.errorCode] || failure);
  sync();
}
function abortDrag(event) {
  if (current?.drag?.pointerId !== event.pointerId) return;
  current.drag = null;
  select(null);
  message('还没选好。请拖动框出要看的部分。');
}
function track(event) {
  const from = current?.drag;
  if (!from || from.pointerId !== event.pointerId) return;
  const area = trackCrop(event, from, viewport, picture, current.size);
  if (event.type === 'pointerup') {
    if (!area) return abortDrag(event);
    current.drag = null;
  }
  select(area);
}
viewport.onpointerdown = event => {
  if (!current?.ticket || current.busy || current.drag) return;
  current.drag = startCrop(event, viewport, picture, current.region);
  if (!current.drag) return;
  markPart(null);
  if (current.drag.part) sync();
  else select(null);
};
viewport.onpointermove = viewport.onpointerup = track;
viewport.onpointercancel = viewport.onlostpointercapture = abortDrag;
for (const input of fields) input.oninput = () => {
  if (!current?.ticket || current.drag || current.busy) return;
  select(Object.fromEntries(fields.map(item => [item.name, item.valueAsNumber])), true);
};
function setScale(index) {
  current.zoom = index;
  viewport.style.setProperty('--zoom', zoomFactors[index]);
  fit.setAttribute('aria-pressed', String(!index));
  fit.textContent = index ? zoomFactors[index] + '×' : '适应';
}
function magnify(index) {
  if (!current?.ticket || current.busy || current.drag || index < 0 || index >= zoomFactors.length) return;
  const point = imageFocus(viewport, picture, current.size, current.region);
  setScale(index);
  centerImage(viewport, picture, point);
  if (box.dataset.keyboard && current.region) revealCrop(viewport, picture, current.region, box.dataset.keyboard, current.size);
  sync();
}
zoom.onclick = () => magnify(current.zoom + 1);
shrink.onclick = () => magnify(current.zoom - 1);
fit.onclick = () => magnify(0);
dialog.oncancel = e => { e.preventDefault(); close(); };
dialog.onkeydown = e => {
  if (e.isComposing) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); }
  if (e.target.localName === 'input' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (editFromKeyboard(e)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  if (e.key === '-' || e.key === '=' || e.key === '+' || e.key === '0') {
    e.preventDefault();
    e.stopPropagation();
    magnify(e.key === '0' ? 0 : current.zoom + (e.key === '-' ? -1 : 1));
  }
};
function showSuggestion() {
  select(current.suggestion);
  setScale(0);
  // Enlarge the ink without clipping an exponent or either end of the box.
  const rect = box.getBoundingClientRect();
  const level = zoomFactors.findLastIndex(k => k * rect.width <= viewport.clientWidth - 28
    && k * rect.height <= viewport.clientHeight - 20);
  magnify(Math.max(0, level));
}
suggestion.onclick = () => {
  if (!current?.ticket || !current.suggestion || current.drag || current.busy) return;
  if (current.region === current.suggestion) {
    select(null);
    magnify(0);
  } else showSuggestion();
  viewport.focus({ preventScroll: true });
};
cancel.onclick = close;
submit.onclick = apply;
for (const trigger of document.querySelectorAll('[data-crop-open]')) trigger.onclick = () => open(trigger);
