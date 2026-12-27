export const zoomFactors = Object.freeze([1, 1.5, 2, 3, 4, 6, 8]);

// A crop lives in native image pixels. Keep it stable when the preview resizes.
export function cropPixels(from, to, rect, size, visible = rect) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const pixel = (v, origin, span, pixels) => Math.max(0, Math.min(pixels, Math.round((v - origin) / span * pixels)));
  const limit = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const xs = [from, to].map(p => pixel(
    limit(p.x, visible.left, visible.right ?? rect.left + rect.width), rect.left, rect.width, size.width));
  const ys = [from, to].map(p => pixel(
    limit(p.y, visible.top, visible.bottom ?? rect.top + rect.height), rect.top, rect.height, size.height));
  const width = Math.abs(xs[0] - xs[1]), height = Math.abs(ys[0] - ys[1]);
  return width > 0 && height > 0 ? { x: Math.min(...xs), y: Math.min(...ys), width, height } : null;
}

// Exclude borders and scrollbars. Pointer capture keeps reporting positions
// outside this rectangle, even when pixels under the pointer are invisible.
export function visibleFrame(viewport) {
  const bounds = viewport.getBoundingClientRect();
  const left = bounds.left + viewport.clientLeft, top = bounds.top + viewport.clientTop;
  return { left, top, right: left + viewport.clientWidth, bottom: top + viewport.clientHeight };
}

export const cropHandles = Object.freeze(['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw']);

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

// Always start from the initial selection. Rounding updates in the display
// buffer would drift on high-DPI images after several small pointer moves.
export function adjustCrop(area, part, dx, dy, size, frame = size) {
  if (!area || !part || ![dx, dy].every(Number.isFinite)) return null;
  const { x, y, width, height } = area;
  if (width < 6 || height < 6 || x < 0 || y < 0 || x + width > size.width || y + height > size.height) return null;
  const right = x + width, bottom = y + height;
  const x0 = Math.min(x, frame.x || 0), y0 = Math.min(y, frame.y || 0);
  const x1 = Math.max(right, (frame.x || 0) + frame.width);
  const y1 = Math.max(bottom, (frame.y || 0) + frame.height);
  if (part === 'move') {
    return {
      x: clamp(x + Math.round(dx), x0, x1 - width), y: clamp(y + Math.round(dy), y0, y1 - height),
      width, height,
    };
  }
  if (!cropHandles.includes(part)) return null;
  const left = part.includes('w') ? clamp(x + Math.round(dx), x0, right - 6) : x;
  const top = part.includes('n') ? clamp(y + Math.round(dy), y0, bottom - 6) : y;
  const r = part.includes('e') ? clamp(right + Math.round(dx), x + 6, x1) : right;
  const b = part.includes('s') ? clamp(bottom + Math.round(dy), y + 6, y1) : bottom;
  return { x: left, y: top, width: r - left, height: b - top };
}

function visiblePixels(rect, size, frame) {
  return cropPixels({ x: frame.left, y: frame.top }, { x: frame.right, y: frame.bottom }, rect, size, frame);
}

// Start with a visible, editable selection even at high zoom.
export function middleCrop(viewport, picture, size) {
  const frame = visiblePixels(picture.getBoundingClientRect(), size, visibleFrame(viewport));
  if (!frame || frame.width < 6 || frame.height < 6) return null;
  const width = Math.max(6, Math.round(frame.width * .6));
  const height = Math.max(6, Math.round(frame.height * .5));
  return {
    x: frame.x + Math.round((frame.width - width) / 2),
    y: frame.y + Math.round((frame.height - height) / 2),
    width, height,
  };
}

export function cropKey(event, area, part, size) {
  if (!area || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return null;
  if (event.key === ' ') {
    const cycle = { move: 'nw', nw: 'se', se: 'move' };
    return { part: event.repeat ? part : cycle[part], area };
  }
  const step = event.shiftKey ? 10 : 1;
  const arrows = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (!Object.hasOwn(arrows, event.key)) return null;
  const [dx, dy] = arrows[event.key];
  return { area: adjustCrop(area, part, dx, dy, size), part };
}

export function cropHint(part) {
  const action = { move: '移动', nw: '调左上角', se: '调右下角' };
  return '方向键' + action[part] + ' · 空格切换 · Shift 加快';
}

export function cropDescription({ x, y, width, height }) {
  return `距左 ${x}，距上 ${y}，宽 ${width}，高 ${height} 像素`;
}

// Scroll the preview, never the surrounding dialog, when the active
// keyboard corner would otherwise leave the zoomed viewport.
export function revealCrop(viewport, picture, area, part, size) {
  const t = part === 'nw' ? 0 : part === 'se' ? 1 : .5;
  const rect = picture.getBoundingClientRect();
  const frame = visibleFrame(viewport);
  const x = rect.left + (area.x + t * area.width) / size.width * rect.width;
  const y = rect.top + (area.y + t * area.height) / size.height * rect.height;
  viewport.scrollBy({
    left: x - clamp(x, frame.left + 10, frame.right - 10),
    top: y - clamp(y, frame.top + 10, frame.bottom - 10),
    behavior: 'instant',
  });
}

export function startCrop(event, viewport, picture, region) {
  if (!event.isPrimary || event.button !== 0) return null;
  const frame = visibleFrame(viewport);
  const { clientX: x, clientY: y, pointerId } = event;
  if (x < frame.left || x >= frame.right || y < frame.top || y >= frame.bottom) return null;
  viewport.setPointerCapture(pointerId);
  const part = region && event.target?.closest?.('[data-crop-handle]')?.dataset.cropHandle;
  return { x, y, pointerId, rect: picture.getBoundingClientRect(), part, region };
}

export function trackCrop(event, start, viewport, picture, size) {
  const rect = picture.getBoundingClientRect();
  // A resize or a scroll during selection changes which pixels the pointer
  // started on. Do not reinterpret that start as a different location.
  if (['width', 'height', 'left', 'top'].some(k => Math.abs(rect[k] - start.rect[k]) > 1)) return null;
  const end = { x: event.clientX, y: event.clientY };
  if (start.part) {
    const frame = visiblePixels(rect, size, visibleFrame(viewport));
    if (!frame) return null;
    return adjustCrop(start.region, start.part, (end.x - start.x) * size.width / rect.width,
      (end.y - start.y) * size.height / rect.height, size, frame);
  }
  if (event.type === 'pointerup' && (Math.abs(start.x - end.x) < 3 || Math.abs(start.y - end.y) < 3)) return null;
  return cropPixels(start, end, rect, size, visibleFrame(viewport));
}

export function imageFocus(viewport, picture, size, region) {
  if (region) return {
    x: (region.x + region.width / 2) / size.width,
    y: (region.y + region.height / 2) / size.height,
  };
  const frame = visibleFrame(viewport), rect = picture.getBoundingClientRect();
  return {
    x: ((frame.left + frame.right) / 2 - rect.left) / rect.width,
    y: ((frame.top + frame.bottom) / 2 - rect.top) / rect.height,
  };
}

export function centerImage(viewport, picture, point) {
  const frame = visibleFrame(viewport), rect = picture.getBoundingClientRect();
  viewport.scrollBy({
    left: rect.left + point.x * rect.width - (frame.left + frame.right) / 2,
    top: rect.top + point.y * rect.height - (frame.top + frame.bottom) / 2,
    behavior: 'instant',
  });
}
