import {
  centerImage, cropDescription, cropHandles, cropHint, cropKey, imageFocus, middleCrop,
  revealCrop, startCrop, trackCrop, zoomFactors,
} from '../../shared/image-selection.mjs';

const element = name => document.getElementById('crop-' + name);
const dialog = element('dialog'), picture = element('image'), viewport = element('scroll');
const submit = element('submit'), cancel = element('cancel'), zoom = element('zoom');
const fit = element('fit'), shrink = element('shrink');
const box = element('box'), fields = [...element('exact').querySelectorAll('input')];
const errors = {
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
const defaultHelp = help.textContent;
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
  cancel.disabled = Boolean(current?.busy);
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
  if (valid) Object.assign(box.style, {
    left: `${area.x / width * 100}%`, top: `${area.y / height * 100}%`,
    width: `${area.width / width * 100}%`, height: `${area.height / height * 100}%`,
  });
  if (!editing) for (const input of fields) input.value = area?.[input.name] ?? '';
  element('size').setAttribute('aria-live', current.drag || box.dataset.keyboard ? 'off' : 'polite');
  element('size').textContent = valid ? `${area.width} × ${area.height} 像素` : '还未框选';
  if (!current.drag) message(area && !valid ? errors['reading-invalid-crop'] : '');
  sync();
}

async function open(trigger) {
  if (current || dialog.open) return;
  const revision = Number(trigger.dataset.revision);
  const request = current = { trigger, zoom: 0 };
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
  dialog.showModal();
  viewport.scrollTo(0, 0);
  dialog.querySelector('.crop-body').scrollTop = 0;
  try {
    const result = await act('prepare-crop', { revision, stop: trigger.dataset.stop === 'true' });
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
    sync();
  } catch {
    if (current !== request) return;
    element('destination').textContent = '';
    message(failure);
  }
}
function close() {
  if (!current || current.busy) return;
  const trigger = current.trigger;
  if (current.ticket) discard(current.ticket);
  current = null;
  picture.removeAttribute('src');
  dialog.close();
  if (!trigger.offsetWidth) document.getElementById('retry').focus();
}
async function apply() {
  if (submit.disabled || !current?.region || current.busy) return;
  current.busy = true;
  sync();
  const { ticket, region } = current;
  let result;
  try { result = await act('apply-crop', { ticket, region }); }
  catch { message(failure); }
  current.busy = false;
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
cancel.onclick = close;
submit.onclick = apply;
for (const trigger of document.querySelectorAll('[data-crop-open]')) trigger.onclick = () => open(trigger);
