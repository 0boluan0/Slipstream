'use strict';

const { mathRanges, displayEquationParts } = require('../../shared/reading-math.cjs');
const { samePrintedEquation, reconcileFormulas } = require('./formulas');
const { shortDisplay, layoutAgrees, proseForCounting } = require('./layout-agreement');
const { verifiedDisplay } = require('./named-display');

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
function matchingProse(original, padded, { text: source, formulaRegions }, ranges) {
  const prose = ranges.reduceRight((s, { start, end }) => s.slice(0, start) + ' ' + s.slice(end), source);
  const tokens = text => text.toLowerCase().match(/[a-z]{2,}|\d+(?:[.,]\d+)?/gu) || [];
  const expected = tokens(prose);
  if (expected.length < 8) return false;
  for (const { text } of [original, padded]) {
    let index = 0;
    for (const token of tokens(text)) if (token === expected[index]) index++;
    if (index !== expected.length) return false;
  }
  // A subsequence on its own also accepts a dropped second "not" or number.
  const counts = text => {
    const result = new Map();
    for (const word of text.match(/\b(?:[a-z]{3,}|[Nn]ot?|[Ii]f|[Oo]r)\b|\d+(?:[.,]\d+)?/gu) || []) {
      result.set(word, (result.get(word) || 0) + 1);
    }
    return result;
  };
  const edge = counts(proseForCounting(padded, formulaRegions)), retained = counts(source);
  const first = counts(proseForCounting(original, formulaRegions));
  if (![...first].every(([word, n]) => (retained.get(word) || 0) >= Math.min(n, edge.get(word) || 0))) return false;
  // Retain the independent check for prose inadvertently swallowed by a box.
  const plain = text => new Set(text.match(/\b(?:[a-z]{3,}|no|if|or)\b/gu));
  const all = plain(padded.text), present = plain(source);
  return [...plain(original.text)].every(word => !all.has(word) || present.has(word));
}

function checkedLayout(rows, formulas) {
  const doc = rows?.document;
  if (!doc?.text || !(rows.confidence >= .97) || rows.primeReviewConflicts?.length
    || rows.referenceReviewConflicts?.length || rows.proseGlyphConflicts?.length
    || doc.layoutReview || doc.interiorUnresolved || doc.proseOrderUnresolved
    || doc.proseSymbolConflicts?.length) return null;
  const info = rows.formulaOcr, ranges = mathRanges(doc.text);
  if (info?.status !== 'done' || info.clippedBottom || info.unrenderable || info.count < formulas.length
    || info.count !== ranges.length || doc.formulaRegions?.length !== ranges.length
    || !ranges.some(range => range.display) || ranges.some((r, i) => doc.formulaRegions[i].start !== r.start)) return null;
  return ranges;
}

function hasDisplay(original, padded, detected) {
  return original?.confidence >= .7 && padded?.confidence >= .7 && completeDisplay(detected);
}

function completeDisplay({ size, formulas, clippedBottomY }) {
  return size && clippedBottomY == null
    && formulas.some(f => f.display && !f.reviewEdge && f.confidence >= .65
      && f.x > 0 && f.y > 0 && f.w > 0 && f.h > 0 && f.x + f.w < size.width && f.y + f.h < size.height
      && /[=<>]|\\(?:gets|leq|geq|approx|equiv)\b/u.test(f.latex));
}

// For a complete display equation with verifiable surrounding prose, use the
// already detected glyphs in page order. Position is not proof of glyph identity.
async function positionedPassage(original, padded, detected, readRows) {
  if (!hasDisplay(original, padded, detected)) return null;
  const { formulas } = detected;
  const coverage = proseCoverage(original, padded);
  if (!coverage) return null;
  let rows;
  try { rows = await readRows(); }
  catch (error) {
    if (error.name === 'AbortError' || error.isCancellation) throw error;
    return null;
  }
  const ranges = checkedLayout(rows, formulas);
  if (!ranges || rows.document.spacedOperatorUnresolved) return null;
  const doc = rows.document;
  const conflicts = (doc.proseSpellingConflicts || []).filter(({ source, alternative }) =>
    doc.text.includes(source) || doc.text.includes(alternative));
  if (coverage(doc.text) < .9) {
    if (formulas.length !== 1 || ranges.length !== 1
      || !verifiedDisplay({ rows, range: ranges[0], formula: formulas[0], original, padded, coverage })) return null;
  } else if ((conflicts.length || !matchingProse(original, padded, doc, ranges))
    && !layoutAgrees(doc, ranges, original, padded, conflicts)) return null;
  return { source: doc.text, uncertain: ['请放大原图核对公式、文中的符号、上下标和字形。'] };
}

// A corroborating transcript can differ in typography. Compare words,
// numbers, inline math and punctuation in order. Never use this compact
// representation as the source or to reconstruct an individual symbol.
function surroundingText(text) {
  let visible = text;
  for (const r of mathRanges(text).reverse()) {
    visible = visible.slice(0, r.start) + r.tex + visible.slice(r.end);
  }
  return visible
    .replace(/\\(?:left|right)\s*(?=[()])/gu, '')
    .replace(/\\(?:boldsymbol|mathbf)\s*\{\s*([A-Za-z])\s*\}/gu, '$1')
    .replace(/\{\s*([A-Za-z])\s*\}(?=\s*[_^])/gu, '$1')
    .replace(/([_^])\s*\{\s*(\\[A-Za-z]+|[A-Za-z0-9])\s*\}/gu, '$1$2')
    .replace(/\/\s*\{\s*((?:[A-Za-z \t]|\\\|)+)\}/gu, '/ $1 ')
    .match(/\\[a-zA-Z]+|\\\S|[\p{L}\p{M}]+|\p{N}+|[^\s]/gu)?.join('\n') || '';
}

// Sometimes every formula hint comes back verbatim in "uncertain", with
// bare TeX in the body. Discard that broken output only if a complete
// local layout and a separately transcribed equation corroborate it.
async function recoverEchoedFormulas(value, original, padded, detected, readRows) {
  const { formulas } = detected;
  const { source } = value;
  if (/[\b\f\r\t\v]/u.test(source) || detected.clippedBottomY != null || formulas.some(f => f.reviewEdge)) return null;
  const displays = formulas.filter(f => f.display);
  if (displays.length !== 1 || !(displays[0].confidence >= .65) || displays[0].reviewAccent
    || displays[0].reviewSymbol || !(original?.confidence >= .7 && padded?.confidence >= .7)) return null;
  const coverage = proseCoverage(original, padded);
  if (!coverage) return null;
  const lines = source.split('\n');
  const equation = lines.filter(line => !line.includes('$') && /\\[A-Za-z]+/u.test(line)
    && samePrintedEquation(line, displays[0].latex));
  if (equation.length !== 1) return null;
  const rows = await readRows();
  const ranges = checkedLayout(rows, formulas);
  if (!ranges || ranges.length !== formulas.length || coverage(rows.document.text) < .9) return null;
  const doc = rows.document, blocks = ranges.filter(r => r.display);
  if (blocks.length !== 1 || doc.hyphenationReview?.length || doc.proseSpellingConflicts?.length
    || /\be\s+x\s+p\s*\(/u.test(doc.text)) return null;
  const block = blocks[0], { body, label } = displayEquationParts(block.tex);
  if (!samePrintedEquation(body, equation[0])) return null;
  if (doc.spacedOperatorUnresolved) {
    // Require every ambiguous name on this line to have an explicit
    // operator command in the independent transcript. Never infer e*x*p.
    const spaced = body.match(/\\operatorname\s*\{\s*e\s+x\s+p\s*\}\s*(?=\()/gu);
    const explicit = equation[0].match(/\\exp\s*(?=\()/gu);
    if (doc.spacedOperatorUnresolved !== 1 || !spaced || spaced.length !== explicit?.length) return null;
  }
  const i = lines.indexOf(equation[0]);
  const before = lines.slice(0, i).join('\n'), after = lines.slice(i + 1).join('\n');
  const rest = doc.text.slice(block.end).replace(/^[.,;]/u, '');
  if (surroundingText(before) !== surroundingText(doc.text.slice(0, block.start))
    || surroundingText(after) !== surroundingText((label || '') + ' ' + rest)) return null;
  return { source: doc.text, uncertain: ['公式排版不完整，已在本机逐行补读。请核对符号、运算和字形。'] };
}

// A one-line instruction may have too few distinct words for the coverage
// estimate. Require the entire display plus the position, order and exact
// surrounding text from both views. Never join fragments of the readings.
async function shortContext(result, original, padded, detected, readRows) {
  const { formulas } = detected;
  if (formulas.length !== 1 || result.uncertain.length || !original?.blocks?.length || !padded?.blocks?.length
    || !completeDisplay(detected)) return result;
  const [formula] = formulas;
  const [only] = mathRanges(result.source);
  if (!only?.display || only.start !== 0 || only.end !== result.source.length
    || formula.reviewAccent || formula.reviewSymbol || !samePrintedEquation(only.tex, formula.latex)) return result;
  let rows;
  try { rows = await readRows(); }
  catch (error) {
    if (error.name === 'AbortError' || error.isCancellation) throw error;
    return { source: result.source, uncertain: ['公式旁可能有漏字，请核对原图。'] };
  }
  const ranges = checkedLayout(rows, formulas);
  if (ranges?.length !== 1 || rows.formulaOcr.uncertain) return result;
  const doc = rows.document;
  if (doc.spacedOperatorUnresolved || doc.uncertainFormulaCount || doc.proseSpellingConflicts?.length
    || doc.hyphenationReview?.length || !samePrintedEquation(ranges[0].tex, only.tex)) return result;
  if (!shortDisplay(doc, ranges[0], original, padded)) return result;
  return { source: doc.text, uncertain: ['已补读公式旁的短句。请核对原图和条件。'] };
}

// An image model can return just one formula crop instead of the whole
// excerpt. Recover only an extensive omission supported by both local readings.
async function recoverMissingLines(result, original, padded, detected, readRows) {
  const coverage = proseCoverage(original, padded);
  if (!coverage) return shortContext(result, original, padded, detected, readRows);
  if (coverage(result.source) >= .55) return result;
  const invalid = () => new Error('reading-image-no-text');
  const { readingTextFromOcr } = require('../reading-document');
  const rows = await readRows();
  const count = detected.formulas.length;
  if (!(rows?.confidence >= .9) || detected.clippedBottomY != null
    || rows.formulaOcr?.status !== 'done' || rows.formulaOcr.clippedBottom
    || rows.formulaOcr.unrenderable || rows.formulaOcr.count < count) throw invalid();
  const doc = readingTextFromOcr(rows);
  if (!doc.text || doc.layoutReview || doc.interiorUnresolved || doc.proseOrderUnresolved
    || mathRanges(doc.text).length < count) throw invalid();
  if (coverage(doc.text) < .9) {
    const ranges = checkedLayout(rows, detected.formulas);
    if (count !== 1 || ranges?.length !== 1 || !hasDisplay(original, padded, detected)
      || !verifiedDisplay({ rows, range: ranges[0], formula: detected.formulas[0], original, padded, coverage, result })) throw invalid();
    return { source: doc.text, uncertain: ['已补读公式旁的文字。字母大小写或下标可能有误，请对照原图核对。'] };
  }
  return { source: doc.text, uncertain: ['原先漏了几行，已在本机补读。请对照原图核对文字和符号。'] };
}

async function completeVisualReading(value, original, padded, detected, readRows) {
  const result = reconcileFormulas(value, detected);
  const { formulas } = detected;
  // A malformed display cannot be passed off as prose just because its
  // list of echoed hints happens to fit the output size limits.
  const echoed = formulas.some(f => f.display) && formulas.length === value.uncertain.length
    && formulas.every((f, i) => f.latex === value.uncertain[i]);
  if (echoed && value.source.split('\n').some(line =>
    !/[$]|\\[[\]()]/u.test(line) && /\\[A-Za-z]+/u.test(line) && /[=<>]/u.test(line))) {
    const reading = await recoverEchoedFormulas(value, original, padded, detected, readRows);
    if (!reading) throw new Error('reading-image-math-mismatch');
    return reading;
  }
  return recoverMissingLines(result, original, padded, detected, readRows);
}

module.exports = { agreedProse, positionedPassage, completeVisualReading, recoverMissingLines };
