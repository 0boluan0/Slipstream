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

export function startCrop(event, viewport, picture) {
  if (!event.isPrimary || event.button !== 0) return null;
  const frame = visibleFrame(viewport);
  const { clientX: x, clientY: y, pointerId } = event;
  if (x < frame.left || x >= frame.right || y < frame.top || y >= frame.bottom) return null;
  viewport.setPointerCapture(pointerId);
  return { x, y, pointerId, rect: picture.getBoundingClientRect() };
}

export function trackCrop(event, start, viewport, picture, size) {
  const rect = picture.getBoundingClientRect();
  // A resize or a scroll during selection changes which pixels the pointer
  // started on. Do not reinterpret that start as a different location.
  if (['width', 'height', 'left', 'top'].some(k => Math.abs(rect[k] - start.rect[k]) > 1)) return null;
  const end = { x: event.clientX, y: event.clientY };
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
