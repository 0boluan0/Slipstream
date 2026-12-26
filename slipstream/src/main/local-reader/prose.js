'use strict';

function proseLayout(reading) {
  const blocks = reading?.blocks;
  if (!(reading?.confidence >= .98) || !Array.isArray(blocks) || !blocks.length || blocks.length > 10) return false;
  if (blocks.map(row => row.text).join('\n') !== reading.text) return false;
  let prior;
  for (const row of blocks) {
    const box = row.boundingBox;
    if (!(row.confidence >= .98) || !box || ![box.x, box.y, box.w, box.h].every(Number.isFinite)
      || box.w <= 0 || box.h <= 0 || !(row.text?.trim())) return false;
    if (prior) {
      const separation = (prior.y + prior.h / 2) - (box.y + box.h / 2);
      if (Math.abs(box.x - blocks[0].boundingBox.x) > .08 || separation < .65 * Math.max(prior.h, box.h)
        || separation > 2.7 * Math.max(prior.h, box.h)) return false;
    }
    prior = box;
  }
  return true;
}

// Strictly an optimization. Any hint of notation, a missing row, columns or
// disagreement sends the original pixels through normal visual transcription.
function agreedProse(original, padded, detected) {
  if (!Array.isArray(detected?.formulas) || detected.formulas.length || detected.clippedBottomY != null) return null;
  const text = original?.text;
  if (!text || text.length > 1200 || text !== padded?.text || !proseLayout(original) || !proseLayout(padded)) return null;
  if (!/^[a-zA-Z0-9,.:;?!"'’“”‘’()\s–—-]+$/u.test(text) || !/[a-zA-Z]{3}/u.test(text)
    || /\b[B-HJ-Zb-z]\b|\d[A-Za-z]|[A-Za-z]\d|-\s*\n/u.test(text)) return null;
  return text;
}

module.exports = { agreedProse };
