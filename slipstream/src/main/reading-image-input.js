'use strict';

const { validateReadingImage, imageReadingAvailable } = require('./reading-image');

// A model switch while the local crop was visible must never send the pixels
// to a different destination. The renderer cannot supply a file path or URL.
function imageForReading(payload, settings, nativeImage = require('electron').nativeImage) {
  const target = payload?.destination;
  const endpoint = settings.activeBackend === 'custom' ? settings.customEndpointUrl
    : settings.activeBackend === 'ollama' ? settings.ollamaBaseUrl : '';
  if (!imageReadingAvailable(settings) || settings.screenshotReadingMode !== 'image'
    || target?.backend !== settings.activeBackend || target.model !== settings.activeModel || target.endpoint !== endpoint)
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
  return { image: decoded.toDataURL(), decoded };
}

module.exports = { imageForReading };
