'use strict';

const detectorSide = 800;
const cropSide = 384;
const marginFor = width => Math.max(8, Math.round(width * .04));

function checkSize(data, bytes) {
  if (!(data instanceof Uint8Array) || data.byteLength !== bytes) throw new Error('formula-image-size');
}

function detectorInput({ width, height }, bitmap) {
  checkSize(bitmap, width * height * 4);
  const margin = marginFor(width);
  const paddedWidth = width + 2 * margin;
  const paddedHeight = Math.max(height + 2 * margin, Math.ceil(paddedWidth / 2));
  const side = detectorSide, plane = side * side;
  const data = new Uint8Array(plane * 3);
  // Sample the white margin virtually. For a single wide line the previous
  // padded bitmap grew quadratically with width. Keep the exact bilinear
  // coordinates and round to bytes before sending the small RGB planes.
  const position = (i, length) => Math.min(length - 1, Math.max(0, (i + .5) * length / side - .5));
  const offset = (x, y) => x < 0 || x >= width || y < 0 || y >= height ? -1 : (y * width + x) * 4;
  const channel = (index, c) => index === -1 ? 255 : bitmap[index + 2 - c];
  const xs = Float64Array.from({ length: side }, (_, i) => position(i, paddedWidth));
  for (let row = 0; row < side; row++) {
    const py = position(row, paddedHeight), top = Math.floor(py);
    const dy = py - top, y = top - margin;
    for (let col = 0; col < side; col++) {
      const px = xs[col], left = Math.floor(px);
      const dx = px - left, x = left - margin;
      const a = offset(x, y), b = offset(x + 1, y);
      const d = offset(x, y + 1), e = offset(x + 1, y + 1);
      for (let c = 0; c < 3; c++) {
        data[c * plane + row * side + col] = Math.round(
          (1 - dy) * ((1 - dx) * channel(a, c) + dx * channel(b, c))
          + dy * ((1 - dx) * channel(d, c) + dx * channel(e, c)));
      }
    }
  }
  return { data, width: paddedWidth, height: paddedHeight };
}

function detectorTensorData(bytes) {
  checkSize(bytes, 3 * detectorSide * detectorSide);
  const data = new Float32Array(bytes.length);
  for (let i = 0; i < data.length; i++) data[i] = bytes[i] / 255;
  return data;
}

function cropTensorData(bitmap) {
  const plane = cropSide * cropSide;
  checkSize(bitmap, plane * 4);
  const data = new Float32Array(3 * plane);
  // nativeImage uses BGRA on both supported Mac architectures.
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) {
    data[c * plane + i] = (bitmap[i * 4 + 2 - c] / 255 - .5) / .5;
  }
  return data;
}

module.exports = { marginFor, detectorSide, cropSide, detectorInput, detectorTensorData, cropTensorData };
