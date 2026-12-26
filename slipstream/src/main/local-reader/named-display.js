'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');
const { samePrintedEquation } = require('./formulas');
const { isolatedDisplay } = require('./layout-agreement');

// Comparison only. Never use flattened characters for translation or display.
// Avoid interpreting unsupported commands, fractions or ambiguous indices.
function lettering(tex) {
  const names = /\\(?:operatorname\*?|mathrm)\s*\{([a-zA-Z \t-]+)\}/gu;
  const plain = tex.replace(names, ' $1 ');
  if (plain === tex) return null;
  const indexed = new Set();
  let removed = 0;
  const text = plain.replace(/\\ast\b/gu, '*').replace(/\\([{}])/gu, '$1').replace(/\s+/gu, '')
    .replace(/([A-Za-z])_\{([A-Za-z0-9])\}/gu, (atom, base, index, offset) => {
      indexed.add(offset - removed);
      const visible = base + index;
      removed += atom.length - visible.length;
      return visible;
    });
  if (!/^[a-zA-Z0-9(){}.,+*=<>-]+$/u.test(text)) return null;
  return { text, indexed };
}

// With a complete corroborating transcript, a subscripted letter may look
// like a capital in plain OCR. This still requires the same variable, index,
// function names, signs and order. Warn the reader about the disagreement.
function indexedMatch({ text, indexed }, prints, result, tex) {
  if (!indexed.size || result.uncertain.length) return false;
  const [range] = mathRanges(result.source);
  if (!range?.display || range.start !== 0 || range.end !== result.source.length || !samePrintedEquation(range.tex, tex)) return false;
  const marks = s => (s.match(/[A-Za-z]{3,}|\d+|[=+*<>≥≤−-]/gu) || []).join(' ');
  const required = marks(text);
  if (prints.some(raw => marks(raw) !== required)) return false;
  return prints.some(raw => raw.length === text.length && [...text].every((ch, i) =>
    ch === raw[i] || (indexed.has(i) && ch.toLowerCase() === raw[i].toLowerCase())));
}

function verifiedDisplay({ rows, range, formula, original, padded, coverage, result }) {
  const doc = rows.document;
  if (formula.reviewAccent || formula.reviewSymbol || rows.formulaOcr.uncertain || doc.uncertainFormulaCount
    || doc.spacedOperatorUnresolved || doc.hyphenationReview?.length || doc.proseSpellingConflicts?.length
    || !samePrintedEquation(range.tex, formula.latex)) return false;
  const letters = lettering(range.tex);
  if (!letters || coverage(doc.text + ' ' + letters.text) < .9) return false;
  const prints = isolatedDisplay(doc, range, original, padded);
  if (!prints) return false;
  if (result) return indexedMatch(letters, prints, result, range.tex);
  return !letters.indexed.size && prints.every(raw => raw === letters.text);
}

module.exports = { verifiedDisplay };
