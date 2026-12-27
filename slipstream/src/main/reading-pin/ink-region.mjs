// A suggestion for a labelled, single-line equation. Keep this in image
// coordinates. It never calls a service or changes the transcription.
function labelledExpression(target) {
  const { source, start, before } = target || {};
  if (typeof source !== 'string' || typeof before !== 'string' || !before.length
    || !Number.isSafeInteger(start) || start < 1 || source.slice(start, start + before.length) !== before) return false;
  const label = source.slice(0, start);
  return /^[^:：\r\n]+[:：][ \t]*$/u.test(label) && /\p{L}{2}/u.test(label)
    && /^[ \t]*[.。]?[ \t]*$/u.test(source.slice(start + before.length));
}

const maxPixels = 2_000_000;
function usableSize(width, height) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && height >= 32 && width >= height * 3 && width * height <= maxPixels;
}

export function suggestFromPicture(target, picture) {
  const { naturalWidth: width, naturalHeight: height } = picture;
  if (!labelledExpression(target) || !usableSize(width, height)) return null;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(picture, 0, 0);
    return suggestInkRegion(target, ctx.getImageData(0, 0, width, height));
  } catch {
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Flood-fill dark ink on paper, or light ink on a dark page. Ignore sparse
// scan noise. Bound both the working set and the number of fragments.
function strokes({ width, height, data }) {
  const count = width * height;
  const mask = new Uint8Array(count);
  let bright = 0, dark = 0;
  for (let pixel = 0; pixel < count; pixel++) {
    const i = pixel * 4;
    if (data[i + 3] < 160) continue;
    const light = data[i] + data[i + 1] + data[i + 2];
    if (light > 3 * 175) bright++;
    if (light < 3 * 80) dark++;
    mask[pixel] = light < 3 * 140 ? 1 : 2;
  }
  if (Math.max(dark, bright) < count * .66) return [];
  const ink = bright > dark ? 1 : 2;
  const stack = new Int32Array(count);
  const marks = [];
  for (let pixel = 0; pixel < count; pixel++) {
    if (mask[pixel] !== ink) continue;
    let x = width, y = height, right = 0, bottom = 0, n = 0;
    let size = 1;
    stack[0] = pixel;
    mask[pixel] = 0;
    while (size) {
      const index = stack[--size];
      const column = index % width, row = (index - column) / width;
      x = Math.min(x, column);
      y = Math.min(y, row);
      right = Math.max(right, column + 1);
      bottom = Math.max(bottom, row + 1);
      n++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const next = index + dy * width + dx;
        if (column + dx >= 0 && column + dx < width && mask[next] === ink) {
          mask[next] = 0;
          stack[size++] = next;
        }
      }
    }
    if (n >= 3) marks.push({ x, y, right, bottom, w: right - x, h: bottom - y, n });
    if (marks.length > 600) return [];
  }
  return marks;
}

function afterLabel(a, b, marks, dots, width, height) {
  // Use the spacing of two aligned dots as a local scale. Require text on
  // the left, a gap after the punctuation, then strokes of an expression.
  const top = a.y + .5 * a.h, step = b.y + .5 * b.h - top;
  if (step < 6 || step > .28 * height || Math.max(a.h, b.h) > .86 * step || Math.min(a.h, b.h) < .17 * step
    || Math.abs((a.x + a.right) - (b.x + b.right)) > .64 * step) return null;
  const left = Math.min(a.x, b.x), edge = Math.max(a.right, b.right);
  if (left < 5 * step || width - edge < 8 * step) return null;
  const mid = top + step / 2;
  const large = marks.filter(o => o !== a && o !== b && o.n >= .05 * step * step && o.h >= .21 * step);
  const row = large.filter(o => o.y < mid + .87 * step && o.bottom > mid - .87 * step);
  if (!row.some(o => o.right <= left && o.right >= left - 2 * step && o.h >= 1.14 * step && o.h <= 4.4 * step)
    || row.some(o => o.right > left && o.x < edge + .57 * step)) return null;
  const body = row.filter(o => o.x > edge);
  if (body.length < 3) return null;
  const first = Math.min(...body.map(o => o.x));
  if (first - edge > 7 * step || Math.max(...body.map(o => o.right)) - first < 7 * step) return null;
  const start = Math.min(...body.map(o => o.y)), end = Math.max(...body.map(o => o.bottom));
  if (end - start < step * 1.7 || end - start > step * 9) return null;

  // Include detached accents and indices but do not guess across rows or
  // accept ink that runs out of the available image.
  // Two similar separators on the same baseline could be different entries.
  if (dots.some(p => p.x >= edge + step && Math.abs(p.y + p.h / 2 - top) < .45 * step && p.h <= .86 * step
    && dots.some(q => Math.abs(q.x - p.x) <= .4 * step && q.h <= .86 * step
      && Math.abs(q.y + q.h / 2 - top - step) < .45 * step))) return null;
  const x = Math.floor((edge + first) / 2);
  const region = large.filter(o => o.x >= x && o.y < end + step * .4 && o.bottom > start - step * .4);
  const high = Math.min(...region.map(o => o.y)), low = Math.max(...region.map(o => o.bottom));
  if (high < 2 || low > height - 2 || low - high > 9 * step || region.some(o => o.x <= x || o.right >= width - 1)) return null;
  const padding = Math.round(1.2 * step);
  const before = large.filter(o => o.x >= x && o.bottom <= high);
  const after = large.filter(o => o.x >= x && o.y >= low);
  const y = Math.max(0, high - padding, Math.ceil((high + Math.max(-height, ...before.map(o => o.bottom))) / 2));
  const right = Math.min(width, Math.max(...region.map(o => o.right)) + Math.round(1.8 * step));
  const bottom = Math.min(height, low + padding, Math.floor((low + Math.min(2 * height, ...after.map(o => o.y))) / 2));
  return y < high && bottom > low ? { x, y, width: right - x, height: bottom - y } : null;
}

export function suggestInkRegion(target, image) {
  if (!labelledExpression(target) || !image || !usableSize(image.width, image.height)
    || image.data?.length !== image.width * image.height * 4) return null;
  const marks = strokes(image);
  const dots = marks.filter(o => o.n >= 6 && o.h >= 2 && o.w >= 2 && o.w >= .42 * o.h && o.w <= 2 * o.h && o.n >= o.w * o.h * .35);
  if (dots.length > 150) return null;
  let found = null;
  for (const a of dots) for (const b of dots) {
    const area = afterLabel(a, b, marks, dots, image.width, image.height);
    if (!area) continue;
    if (found) return null;
    found = area;
  }
  return found;
}
