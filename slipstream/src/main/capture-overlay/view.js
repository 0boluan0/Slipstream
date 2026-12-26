'use strict';

const get = id => document.getElementById(id);
const screenImage = get('screen'), selection = get('selection'), pointer = get('pointer');
const guide = get('guide'), detail = get('detail'), size = get('size'), lens = get('lens');
const defaultInstruction = get('instruction').textContent;
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
let origin = null, cursor = null, submitted = false, magnify = false;
let displaySize, imageSize;

function point(event) {
  return { x: clamp(event.clientX, 0, innerWidth), y: clamp(event.clientY, 0, innerHeight) };
}

function region(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

// A platform can constrain the window. Map the drawn rectangle back to
// display coordinates before either measuring or submitting it.
function measure(rect) {
  const kx = displaySize.width / innerWidth, ky = displaySize.height / innerHeight;
  const area = { x: rect.x * kx, y: rect.y * ky, width: rect.width * kx, height: rect.height * ky };
  return { area, pixels: window.captureSelectionRect(area, displaySize, imageSize) };
}

function drawLens({ x, y }) {
  const ctx = lens.getContext('2d');
  const sx = screenImage.naturalWidth / innerWidth, sy = screenImage.naturalHeight / innerHeight;
  const width = lens.width / 2, height = lens.height / 2;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = '#e1e6ef';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(screenImage, (x - width / 8) * sx, (y - height / 8) * sy,
    width * sx / 4, height * sy / 4, 0, 0, width, height);
  // Leave a clear centre so thin strokes, primes and indices stay visible.
  ctx.translate(width / 2, height / 2);
  ctx.beginPath();
  for (const sign of [1, -1]) {
    ctx.moveTo(sign * width / 2, 0);
    ctx.lineTo(sign * 6, 0);
    ctx.moveTo(0, sign * height / 2);
    ctx.lineTo(0, sign * 6);
  }
  for (const [colour, line] of [['#ffffffde', 2.5], ['#1561ed', 1]]) {
    ctx.lineWidth = line;
    ctx.strokeStyle = colour;
    ctx.stroke();
  }
}

function positionDetail(rect, width, height) {
  const gap = 20, padding = 5;
  if (width + 2 * padding > innerWidth || height + 2 * padding > innerHeight) return false;
  const top = clamp(cursor.y - height / 2, padding, innerHeight - height - padding);
  const left = clamp(cursor.x - width / 2, padding, innerWidth - width - padding);
  // A reader may still be dragging to the end of this line. Keep the
  // unselected words ahead of the pointer clear wherever space permits.
  const horizontal = [[cursor.x + gap, top], [cursor.x - width - gap, top]];
  const vertical = [[left, cursor.y - height - gap], [left, cursor.y + gap]];
  const positions = rect ? vertical.concat(horizontal) : horizontal.concat(vertical);
  for (const [x, y] of positions) {
    if (x < padding || x + width > innerWidth - padding || y < padding || y + height > innerHeight - padding) continue;
    if (rect && x + width + padding > rect.x && x - padding < rect.x + rect.width
      && y + height + padding > rect.y && y - padding < rect.y + rect.height) continue;
    detail.style.left = Math.round(x) + 'px';
    detail.style.top = Math.round(y) + 'px';
    return true;
  }
  return false;
}

function render() {
  pointer.hidden = !cursor;
  guide.hidden = Boolean(origin || magnify && cursor);
  selection.hidden = !origin;
  get('dim').hidden = Boolean(origin);
  if (!cursor || !imageSize) { detail.hidden = true; return; }
  pointer.style.left = cursor.x + 'px';
  pointer.style.top = cursor.y + 'px';
  if (cursor.y > innerHeight - 140) guide.classList.add('above');
  else if (cursor.y < 140) guide.classList.remove('above');
  const rect = origin && region(origin, cursor);
  if (rect) {
    Object.assign(selection.style, { left: rect.x + 'px', top: rect.y + 'px',
      width: rect.width + 'px', height: rect.height + 'px' });
  }
  const pixels = rect && measure(rect).pixels;
  const showLens = magnify && positionDetail(rect, 152, 88 + (pixels ? 26 : 0));
  detail.hidden = !showLens && (!pixels || !positionDetail(rect, 116, 26));
  if (detail.hidden) return;
  lens.hidden = !showLens;
  if (showLens) drawLens(cursor);
  size.hidden = !pixels;
  if (pixels) size.textContent = `${pixels.width} × ${pixels.height} px`;
}

function reset(message) {
  origin = null;
  submitted = false;
  get('instruction').textContent = message || defaultInstruction;
  render();
}
function cancel() {
  if (submitted) return;
  submitted = true;
  void window.captureOverlay.act('cancel');
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') cancel();
  if (event.key === 'Shift' && !magnify) { magnify = true; render(); }
});
document.addEventListener('keyup', event => {
  if (event.key === 'Shift') { magnify = false; render(); }
});
document.addEventListener('contextmenu', event => { event.preventDefault(); cancel(); });
document.addEventListener('pointerdown', event => {
  if (event.button !== 0 || submitted || origin || !imageSize) return;
  cursor = point(event);
  origin = { ...cursor, id: event.pointerId };
  magnify = event.shiftKey;
  document.body.setPointerCapture(event.pointerId);
  render();
});
document.addEventListener('pointermove', event => {
  if (submitted || (origin && origin.id !== event.pointerId)) return;
  cursor = point(event);
  magnify = event.shiftKey;
  render();
});
document.addEventListener('pointerleave', () => {
  if (!origin && !submitted) { cursor = null; render(); }
});
for (const type of ['pointercancel', 'lostpointercapture']) document.addEventListener(type, event => {
  if (origin?.id === event.pointerId && !submitted) reset();
});
document.addEventListener('pointerup', async event => {
  if (!origin || origin.id !== event.pointerId || event.button !== 0 || submitted) return;
  // A fast release can arrive several characters after the last move event.
  cursor = point(event);
  const { area, pixels } = measure(region(origin, cursor));
  magnify = false;
  if (!pixels) { reset('选区太小，请再拖大一点'); return; }
  submitted = true;
  render();
  try { if (await window.captureOverlay.act('select', area)) return; }
  catch { /* allow a second attempt if the same overlay is still open */ }
  reset('框选未完成，请重新拖动');
});
window.captureOverlay.act('ready').then(snapshot => {
  screenImage.onload = () => {
    displaySize = snapshot.displaySize ?? { width: innerWidth, height: innerHeight };
    imageSize = snapshot.imageSize ?? { width: screenImage.naturalWidth, height: screenImage.naturalHeight };
    void window.captureOverlay.act('visible');
  };
  screenImage.onerror = cancel;
  screenImage.src = snapshot.image;
}).catch(cancel);
