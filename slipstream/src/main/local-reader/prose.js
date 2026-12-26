'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');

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

function wordsOf(text) {
  return new Set(text?.toLowerCase().match(/[a-z]{3,}/gu) || []);
}

function proseCoverage(original, padded) {
  const edge = wordsOf(padded?.text);
  const shared = [...wordsOf(original?.text)].filter(word => edge.has(word));
  if (shared.length < 8) return null;
  return source => {
    const words = wordsOf(source);
    return shared.filter(word => words.has(word)).length / shared.length;
  };
}

// Ignore noisy OCR of the equations, but require the surrounding words and
// numbers in the same order in both plain views. Never splice the readings.
function matchingProse(original, padded, source, ranges) {
  const prose = ranges.reduceRight((s, { start, end }) => s.slice(0, start) + ' ' + s.slice(end), source);
  const tokens = text => text.toLowerCase().match(/[a-z]{2,}|\d+(?:[.,]\d+)?/gu) || [];
  const expected = tokens(prose);
  if (expected.length < 8) return false;
  for (const text of [original, padded]) {
    let index = 0;
    for (const token of tokens(text)) if (token === expected[index]) index++;
    if (index !== expected.length) return false;
  }
  // A subsequence on its own would also accept a dropped word such as "not".
  const plain = text => new Set(text.match(/\b(?:[a-z]{3,}|no|if|or)\b/gu));
  const edge = plain(padded), retained = plain(source);
  return [...plain(original)].every(word => !edge.has(word) || retained.has(word));
}

// For a complete display equation with verifiable surrounding prose, use the
// already detected glyphs in page order. Position is not proof of glyph identity.
async function positionedPassage(original, padded, detected, readRows) {
  const { size, formulas, clippedBottomY } = detected;
  if (!size || clippedBottomY != null || !(original?.confidence >= .7 && padded?.confidence >= .7)
    || !formulas.some(f => f.display && !f.reviewEdge && f.confidence >= .65
      && f.x > 0 && f.y > 0 && f.w > 0 && f.h > 0 && f.x + f.w < size.width && f.y + f.h < size.height
      && /[=<>]|\\(?:gets|leq|geq|approx|equiv)\b/u.test(f.latex))) return null;
  const coverage = proseCoverage(original, padded);
  if (!coverage) return null;
  let rows;
  try { rows = await readRows(); }
  catch (error) {
    if (error.name === 'AbortError' || error.isCancellation) throw error;
    return null;
  }
  const doc = rows?.document;
  if (!doc?.text || !(rows.confidence >= .97) || rows.primeReviewConflicts?.length
    || rows.referenceReviewConflicts?.length || rows.proseGlyphConflicts?.length
    || doc.layoutReview || doc.interiorUnresolved || doc.proseOrderUnresolved
    || doc.spacedOperatorUnresolved || doc.proseSymbolConflicts?.length
    || doc.proseSpellingConflicts?.some(({ source, alternative }) => doc.text.includes(source) || doc.text.includes(alternative))
    || coverage(doc.text) < .9) return null;
  const info = rows.formulaOcr, ranges = mathRanges(doc.text);
  if (info?.status !== 'done' || info.clippedBottom || info.unrenderable || info.count < formulas.length
    || info.count !== ranges.length || doc.formulaRegions?.length !== ranges.length
    || !ranges.some(range => range.display) || ranges.some((r, i) => doc.formulaRegions[i].start !== r.start)
    || !matchingProse(original.text, padded.text, doc.text, ranges)) return null;
  return { source: doc.text, uncertain: ['请放大原图核对公式、文中的符号、上下标和字形。'] };
}

// An image model can return just one formula crop instead of the whole
// excerpt. Recover only an extensive omission supported by both local readings.
async function recoverMissingLines(result, original, padded, detected, readRows) {
  const coverage = proseCoverage(original, padded);
  if (!coverage || coverage(result.source) >= .55) return result;
  const invalid = () => new Error('reading-image-no-text');
  const { readingTextFromOcr } = require('../reading-document');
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

module.exports = { agreedProse, positionedPassage, recoverMissingLines };
