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

// An image model can return just one formula crop instead of the whole
// excerpt. Only an extensive omission supported by *both* local readings
// warrants the slower, position-aware OCR path. Never merge their sentences.
function wordsOf(text) {
  return new Set(text?.toLowerCase().match(/[a-z]{3,}/gu) || []);
}

async function recoverMissingLines(result, original, padded, detected, readRows) {
  const edge = wordsOf(padded?.text);
  const shared = [...wordsOf(original?.text)].filter(word => edge.has(word));
  if (shared.length < 8) return result;
  const coverage = source => {
    const words = wordsOf(source);
    return shared.filter(word => words.has(word)).length / shared.length;
  };
  if (coverage(result.source) >= .55) return result;
  const invalid = () => new Error('reading-image-no-text');
  const { readingTextFromOcr } = require('../reading-document');
  const { mathRanges } = require('../../shared/reading-math.cjs');
  const rows = await readRows();
  const count = detected.formulas.length;
  if (!(rows?.confidence >= .9) || detected.clippedBottomY != null
    || rows.formulaOcr?.status !== 'done' || rows.formulaOcr.clippedBottom
    || rows.formulaOcr.unrenderable || rows.formulaOcr.count < count) throw invalid();
  const doc = readingTextFromOcr(rows);
  if (!doc.text || doc.layoutReview || doc.interiorUnresolved || doc.proseOrderUnresolved
    || coverage(doc.text) < .9 || mathRanges(doc.text).length < count) throw invalid();
  return { source: doc.text, uncertain: ['原先漏了几行，已在本机补读。请对照原图核对文字和符号。'] };
}

module.exports = { agreedProse, recoverMissingLines };
