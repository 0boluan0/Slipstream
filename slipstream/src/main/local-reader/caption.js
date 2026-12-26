'use strict';

// Apple Vision line boxes use normalized image coordinates, origin bottom left.
// Look for a single complete caption separated from short, scattered labels.
// A body paragraph that merely cites a figure should take the regular path.
const FIGURE = /^fig(?:ure|\.)\s+\d+(?:\.\d+)*(?:[.:]|\s)/iu;

function validBlock(row) {
  const box = row?.boundingBox;
  return typeof row?.text === 'string' && box
    && [box.x, box.y, box.w, box.h].every(Number.isFinite)
    && box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0
    && box.x + box.w <= 1.01 && box.y + box.h <= 1.01;
}

function captionRows(reading) {
  const blocks = reading?.blocks;
  if (!Array.isArray(blocks) || blocks.length < 3 || blocks.length > 160 || !blocks.every(validBlock)) return null;
  const labels = blocks.filter(row => FIGURE.test(row.text));
  if (labels.length !== 1) return null;
  const anchor = labels[0].boundingBox;
  const side = anchor.x > .55 && anchor.y + anchor.h > .7;
  if (!side && anchor.y + anchor.h > .48) return null;

  const prose = [], diagram = [];
  for (const row of blocks) {
    const box = row.boundingBox;
    if (side ? box.x >= anchor.x - .032 : box.y <= anchor.y + .25 * anchor.h) {
      prose.push(row);
    } else {
      if (side ? box.x + box.w > anchor.x : box.y < anchor.y + anchor.h) return null;
      diagram.push(row);
    }
  }
  if (prose.length > 10 || diagram.length < 2 || !diagram.some(row => row.text.length < 14)
    || diagram.some(row => row.text.length > 56)) return null;
  const xs = diagram.map(row => row.boundingBox.x);
  if (Math.max(...xs) - Math.min(...xs) < .08) return null;
  prose.sort((a, b) => b.boundingBox.y - a.boundingBox.y);
  if (prose[0] !== labels[0]) return null;
  for (const [index, row] of prose.entries()) {
    const box = row.boundingBox;
    if (!(row.confidence >= .98) || !row.text.trim() || Math.abs(box.x - anchor.x) > .135
      || box.h < .6 * anchor.h || box.h > 1.65 * anchor.h) return null;
    if (!index) continue;
    const previous = prose[index - 1].boundingBox;
    const gap = (previous.y + previous.h / 2) - (box.y + box.h / 2);
    if (gap < .65 * anchor.h || gap > 1.9 * anchor.h) return null;
  }
  const text = prose.map(row => row.text).join('\n');
  if (text.length > 1200 || !/[.!?]$/u.test(text) || (text.match(/[a-z]{3,}/giu) || []).length < 4
    || !/^[A-Za-z0-9 .,:;?!()\n'’%“”–—-]+$/u.test(text)) return null;
  return { text, side };
}

function agreedCaption(original, padded, detected) {
  if (!Array.isArray(detected?.formulas) || detected.clippedBottomY != null) return null;
  const a = captionRows(original), b = captionRows(padded);
  if (!a || a.text !== b?.text || a.side !== b.side) return null;
  // Do not discard indices, accents or equations when switching to text.
  if (detected.formulas.some(f => !f || f.display || f.reviewAccent || f.reviewEdge || f.reviewSymbol
    || typeof f.latex !== 'string' || !/^[A-Za-z](?:\s*[.!,])?$/u.test(f.latex.trim()))) return null;
  return a.text;
}

module.exports = { agreedCaption };
