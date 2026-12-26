import { cropPixels } from '../../shared/image-selection.mjs';

const element = name => document.getElementById('crop-' + name);
const dialog = element('dialog'), picture = element('image'), stage = element('stage');
const submit = element('submit'), cancel = element('cancel'), zoom = element('zoom');
const box = element('box'), fields = [...element('exact').querySelectorAll('input')];
const errors = {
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

function message(text = '') {
  element('error').textContent = text;
  element('error').hidden = !text;
}
function sync() {
  const ready = Boolean(current?.ticket && !current.busy);
  submit.disabled = !ready || !current.region || Boolean(current.drag);
  cancel.disabled = Boolean(current?.busy);
  zoom.disabled = !ready;
  for (const input of fields) input.disabled = !ready;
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
  element('size').textContent = valid ? `${area.width} × ${area.height} 像素` : '还未框选';
  if (!current.drag) message(area && !valid ? errors['reading-invalid-crop'] : '');
  sync();
}

async function open(trigger) {
  if (current || dialog.open) return;
  const revision = Number(trigger.dataset.revision);
  const request = current = { trigger };
  picture.src = document.getElementById('source-image').src;
  element('exact').open = false;
  element('destination').textContent = '正在确认处理位置…';
  element('size').textContent = '还未框选';
  box.hidden = true;
  for (const input of fields) input.value = '';
  message();
  zoom.setAttribute('aria-pressed', 'false');
  zoom.textContent = '放大';
  stage.classList.remove('zoom');
  sync();
  dialog.showModal();
  element('scroll').scrollTo(0, 0);
  dialog.scrollTop = 0;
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
  const to = { x: event.clientX, y: event.clientY };
  const area = cropPixels(from, to, picture.getBoundingClientRect(), current.size);
  if (event.type === 'pointerup') {
    if (!area || Math.abs(from.x - to.x) < 3 || Math.abs(from.y - to.y) < 3) return abortDrag(event);
    current.drag = null;
  }
  select(area);
}
stage.onpointerdown = event => {
  if (!event.isPrimary || event.button !== 0 || !current?.ticket || current.busy || current.drag) return;
  stage.setPointerCapture(event.pointerId);
  current.drag = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
  message();
  select(null);
};
stage.onpointermove = stage.onpointerup = track;
stage.onpointercancel = stage.onlostpointercapture = abortDrag;
for (const input of fields) input.oninput = () => {
  if (!current?.ticket || current.drag || current.busy) return;
  select(Object.fromEntries(fields.map(item => [item.name, item.valueAsNumber])), true);
};
zoom.onclick = () => {
  const large = stage.classList.toggle('zoom');
  zoom.setAttribute('aria-pressed', String(large));
  zoom.textContent = large ? '适应窗口' : '放大';
  if (!box.hidden) box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};
dialog.oncancel = e => { e.preventDefault(); close(); };
dialog.onkeydown = e => {
  if (e.isComposing) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); }
};
cancel.onclick = close;
submit.onclick = apply;
for (const trigger of document.querySelectorAll('[data-crop-open]')) trigger.onclick = () => open(trigger);
