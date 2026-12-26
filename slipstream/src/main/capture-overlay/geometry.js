'use strict';

// The on-screen dimensions and the final crop use the same edge rounding.
function selectionRect(value, bounds, imageSize) {
  if (!value || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(value[key]))) return null;
  const { x, y, width, height } = value;
  if (x < 0 || y < 0 || width < 8 || height < 8
    || x + width > bounds.width + 1 || y + height > bounds.height + 1) return null;
  const left = Math.round(x * imageSize.width / bounds.width);
  const top = Math.round(y * imageSize.height / bounds.height);
  const right = Math.min(imageSize.width, Math.round((x + width) * imageSize.width / bounds.width));
  const bottom = Math.min(imageSize.height, Math.round((y + height) * imageSize.height / bounds.height));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

if (typeof module === 'object' && module.exports) module.exports = { selectionRect };
else window.captureSelectionRect = selectionRect;
