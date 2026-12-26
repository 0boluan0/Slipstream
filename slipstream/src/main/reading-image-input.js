'use strict';

const { validateReadingImage, imageReadingAvailable } = require('./reading-image');

// A model switch while the local crop was visible must never send the pixels
// to a different destination. The renderer cannot supply a file path or URL.
function imageDestination(settings) {
  if (!imageReadingAvailable(settings) || settings.screenshotReadingMode !== 'image')
    throw new Error('reading-destination-changed');
  const endpoint = settings.activeBackend === 'custom' ? settings.customEndpointUrl
    : settings.activeBackend === 'ollama' ? settings.ollamaBaseUrl : '';
  return { backend: settings.activeBackend, model: settings.activeModel, endpoint };
}

function decodeSelection(payload, settings, nativeImage = require('electron').nativeImage) {
  const target = payload?.destination, current = imageDestination(settings);
  if (target?.backend !== current.backend || target.model !== current.model || target.endpoint !== current.endpoint)
    throw new Error('reading-destination-changed');
  const bytes = Buffer.from(validateReadingImage(payload.image), 'base64');
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR')
    throw new Error('reading-invalid-image');
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 12_000_000)
    throw new Error('reading-image-too-large');
  const decoded = nativeImage.createFromBuffer(bytes);
  if (decoded.isEmpty() || decoded.getSize().width !== width || decoded.getSize().height !== height)
    throw new Error('reading-invalid-image');
  return decoded;
}

function imageForReading(payload, settings, nativeImage) {
  const decoded = decodeSelection(payload, settings, nativeImage);
  return { image: decoded.toDataURL(), decoded };
}

// A card supplies coordinates, never a replacement image. Validate again here
// so a missing or interrupted selection can never fall back to the full image.
function cropForReading(source, region, settings, nativeImage) {
  const { x, y, width, height } = region || {};
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 6 || height < 6)
    throw new Error('reading-invalid-crop');
  const original = decodeSelection(source, settings, nativeImage);
  const size = original.getSize();
  if (x + width > size.width || y + height > size.height || (width === size.width && height === size.height))
    throw new Error('reading-invalid-crop');
  const decoded = original.crop({ x, y, width, height });
  if (decoded.isEmpty() || decoded.getSize().width !== width || decoded.getSize().height !== height)
    throw new Error('reading-invalid-crop');
  return { image: decoded.toDataURL(), decoded };
}

function readManualClipboard(clipboard, store, options) {
  const { createClipboardPayload } = require('./global-shortcut');
  const payload = createClipboardPayload(clipboard.readText());
  if (payload.originalLength || options?.image !== true || !store.isStoreReady()) return payload;
  return addClipboardPreview({ ...payload, source: 'manual-read' }, store.getAllSettings(), clipboard);
}

// Invoked only by the configured copy shortcut or an explicit home button.
// Rich copies with text keep the text path. Never inspect files or follow URLs.
function addClipboardPreview(payload, settings, clipboard) {
  if (!['shortcut', 'manual-read'].includes(payload.source) || payload.text || payload.truncated || payload.originalLength
    || !imageReadingAvailable(settings) || settings.screenshotReadingMode !== 'image') return payload;
  const empty = { text: '', source: payload.source };
  try {
    const formats = clipboard.availableFormats();
    if (!formats.some(type => type.startsWith('image/')) || formats.includes('text/uri-list')) return payload;
    const image = clipboard.readImage();
    if (image.isEmpty()) return payload;
    const scaleFactor = Math.max(1, ...image.getScaleFactors());
    const { width, height } = image.getSize(scaleFactor);
    if (!width || !height || width * height * scaleFactor ** 2 > 24_000_000) return { ...empty, imageError: 'too-large' };
    const previewPng = image.toPNG({ scaleFactor });
    if (!previewPng.length) return payload;
    return previewPng.length <= 32 * 1024 * 1024
      ? { ...empty, previewPng } : { ...empty, imageError: 'too-large' };
  } catch {
    return payload;
  }
}

module.exports = { imageDestination, imageForReading, cropForReading, addClipboardPreview, readManualClipboard };
