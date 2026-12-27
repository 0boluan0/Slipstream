'use strict';

const { handwriting, formula } = require('./pack');
const { compactDisplay } = require('./ink-display');
const { imageReadingAvailable, validateReadingImage } = require('../reading-image');
const { recordReadingUsage } = require('../reading-usage');

function validateMode(mode) {
  return mode === 'formula' || mode === 'note';
}

function localDestination(settings) {
  return settings?.activeBackend === 'on_device' && settings.screenshotReadingMode === 'image'
    && imageReadingAvailable(settings);
}

function incomplete() {
  return new Error('handwriting-incomplete');
}

// Short crops only. Reject decoding loops, not occasional repeated symbols,
// and never show the beginning of an interrupted expression as a result.
function repeated(text) {
  for (let width = 1; width <= Math.min(80, text.length / 8); width++) {
    const tail = text.slice(-width);
    const copies = Math.max(8, Math.ceil(96 / width));
    if (text.endsWith(tail.repeat(copies))) return true;
  }
  return false;
}

async function transcribe(engine, { image, mode, settingsSnapshot, signal, onUsage, onlyIfIdle, onLocalStage, useFormulaModel }) {
  if (!localDestination(settingsSnapshot)) throw new Error('reading-destination-changed');
  if (!validateMode(mode)) throw new Error('handwriting-mode');
  signal?.throwIfAborted();
  validateReadingImage(image);
  const specialist = mode === 'formula' && useFormulaModel === true;
  const { model } = specialist ? formula : handwriting;
  const content = [
    { type: 'image_url', image_url: { url: image } },
    { type: 'text', text: mode === 'formula' ? 'Formula Recognition:' : 'OCR:' },
  ];
  const payload = {
    model, temperature: 0, stream: true, stream_options: { include_usage: true },
    messages: [{ role: 'user', content }], max_tokens: 496,
  };
  const limit = AbortSignal.timeout(60000);
  const parent = signal ? AbortSignal.any([signal, limit]) : limit;
  return engine.use(async (server, running) => {
    let source = '', reason, usage;
    for await (const event of server.events(payload, running)) {
      running.throwIfAborted();
      if (event.usage) usage = event.usage;
      const choice = event.choices?.[0];
      const chunk = choice?.delta?.content;
      if (chunk != null && chunk !== '') {
        if (reason || typeof chunk !== 'string' || source.length + chunk.length > 4096) throw incomplete();
        source += chunk;
      }
      if (choice?.finish_reason) {
        if (reason) throw incomplete();
        reason = choice.finish_reason;
      }
    }
    running.throwIfAborted();
    if (usage) {
      recordReadingUsage('on_device', model, usage);
      onUsage?.({ model, usage });
    }
    source = source.replace(/\r\n/gu, '\n').trim();
    if (reason !== 'stop' || !source || /(?!\n)\p{Cc}/u.test(source) || repeated(source)) throw incomplete();
    return { source: specialist ? compactDisplay(source) : source };
  }, parent, undefined, specialist ? 'ink-formula' : 'handwriting', { onlyIfIdle, onStage: onLocalStage });
}

module.exports = { transcribe, validateMode, localDestination };
