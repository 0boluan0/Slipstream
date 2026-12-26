// A crop lives in native image pixels. Keep it stable when the preview resizes.
export function cropPixels(from, to, rect, size) {
  if (!(rect.width > 0 && rect.height > 0)) return null;
  const pixel = (v, origin, span, pixels) => Math.max(0, Math.min(pixels, Math.round((v - origin) / span * pixels)));
  const xs = [from, to].map(p => pixel(p.x, rect.left, rect.width, size.width));
  const ys = [from, to].map(p => pixel(p.y, rect.top, rect.height, size.height));
  const width = Math.abs(xs[0] - xs[1]), height = Math.abs(ys[0] - ys[1]);
  return width > 0 && height > 0 ? { x: Math.min(...xs), y: Math.min(...ys), width, height } : null;
}
