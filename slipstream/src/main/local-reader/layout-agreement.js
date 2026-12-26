'use strict';

const { joinVisualHyphenation } = require('../reading-document');

// Compare the order of *all* words, numbers and formula slots. The two Vision
// passes read letter shapes inside the slots as ordinary words. They can
// locate the slots but cannot vouch for the math decoder's transcription.
function tokens(text) {
  return text.match(/@\d+@|[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)?|\p{N}+(?:[.,]\p{N}+)*|[+−=<>≤≥%#&~^/-]/gu) || [];
}
function valid(box) {
  return box && [box.x, box.y, box.w, box.h].every(Number.isFinite)
    && box.x >= 0 && box.y >= 0 && box.w > 0 && box.h > 0 && box.x + box.w <= 1 && box.y + box.h <= 1;
}

function atRight(box, region) {
  return valid(box) && valid(region) && box.x >= Math.max(.78, region.x + region.w)
    && Math.abs(1 - box.y - box.h / 2 - region.y - region.h / 2) < .45 * region.h;
}

function project(view, regions, labels, joins, spaceInside = false) {
  if (!view.blocks?.length || view.text.includes('@') || view.blocks.map(b => b.text).join('\n') !== view.text) return null;
  const inside = regions.map(() => ''), seen = new Set();
  let current = -1, outside = '';
  for (const row of view.blocks) {
    const box = row.boundingBox;
    if (!valid(box) || !row.characters?.length || row.characters.map(c => c.text).join('') !== row.text) return null;
    // An isolated right-hand label must agree in value and position. Never
    // discard a parenthetical number just because it resembles a label.
    const label = labels.find(({ i, value }) => row.text === value && atRight(box, regions[i]));
    if (label) {
      if (seen.has(label.i) || !(row.confidence >= .95)) return null;
      seen.add(label.i);
      continue;
    }
    for (const letter of row.characters) {
      if (/^\s+$/u.test(letter.text)) {
        outside += ' ';
        if (spaceInside && current >= 0) inside[current] += ' ';
        continue;
      }
      const b = letter.boundingBox;
      if (!valid(b)) return null;
      // Vision measures from the lower left, formula regions from the top.
      const x = b.x + b.w / 2, y = 1 - b.y - b.h / 2;
      const i = regions.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
      if (i < 0) {
        outside += letter.text;
        if (/[\p{L}\p{N}]/u.test(letter.text)) current = -1;
      } else {
        inside[i] += letter.text;
        if (current !== i) outside += ' @' + i + '@ ';
        current = i;
      }
    }
    if (spaceInside && current >= 0) inside[current] += ' ';
    outside += '\n';
  }
  if (seen.size !== labels.length) return null;
  return { inside, outside, words: tokens(joinVisualHyphenation(outside, joins, () => false).text) };
}

// Plain OCR can turn a Greek letter into a digit, or a matrix product into
// one long word. Count repetitions in the prose, keeping any equation label.
function proseForCounting(view, regions) {
  if (regions.length > 40 || !regions.every(valid)) return view.text;
  return project(view, regions, [], [])?.outside.replace(/@\d+@/gu, ' ') ?? view.text;
}

function coveredByFormula(raw, tex) {
  // A box engulfing a piece of prose (especially a condition or negation)
  // must not make the disagreement disappear. Only accept a long word when
  // the math transcription also identifies it as an operator.
  const compact = tex.replace(/\s+/gu, '');
  return (raw.match(/[A-Za-z]+/gu) || []).every(word => {
    if (/^(?:if|no|or|to|of|in|by|as|is|at)$/iu.test(word)) return false;
    return word.length < 3 || compact.includes('\\operatorname{' + word + '}')
      || (compact.match(/\\[a-z]+/gu) || []).includes('\\' + word);
  });
}

function layoutAgrees(doc, ranges, original, padded, conflicts) {
  const regions = doc.formulaRegions;
  if (!regions?.length || regions.length > 40 || regions.length !== ranges.length || !regions.every(valid)
    || doc.text.includes('@') || doc.hyphenationReview?.length) return false;
  const labels = [];
  let source = doc.text;
  for (let i = ranges.length - 1; i >= 0; i--) {
    const { tex, display, start, end } = ranges[i];
    const tag = display && /\\tag\s*\{(\d+)\}/u.exec(tex);
    if (tag) labels.push({ i, value: '(' + tag[1] + ')' });
    source = source.slice(0, start) + ' @' + i + '@ ' + source.slice(end);
  }
  const expected = tokens(source);
  const joins = (original.spellJoinCandidates || []).filter(word => padded.spellJoinCandidates?.includes(word));
  const views = [original, padded].map(view => project(view, regions, labels, joins));
  for (const view of views) {
    if (!view || view.words.length !== expected.length || expected.some((word, i) => word !== view.words[i])
      || view.inside.some((raw, i) => !raw || !coveredByFormula(raw, ranges[i].tex))) return false;
  }
  // A disagreement can be disregarded only at the same mathematical slot
  // in both readings. A genuine prose occurrence still requires review.
  return conflicts.every(({ source, alternative }) => !expected.includes(source) && !expected.includes(alternative)
    && views[0].inside.some((raw, i) => tokens(raw).includes(source) && tokens(views[1].inside[i]).includes(alternative)));
}

// A named expression can look like several missing words when the formula
// decoder spaces its letters. Require all prose, including punctuation and
// negations, on the same side of one isolated display in both readings.
function isolatedDisplay(doc, range, original, padded, spaceInside = false) {
  const regions = doc.formulaRegions;
  if (regions?.length !== 1 || !valid(regions[0]) || !range.display || doc.text.includes('@')) return null;
  const before = doc.text.slice(0, range.start), after = doc.text.slice(range.end);
  if (([before, after].join(' ').match(/[A-Za-z]{2,}/gu) || []).length < 4) return null;
  const flatten = text => text.trim().replace(/\s+/gu, ' ');
  const outside = flatten(before + ' @0@ ' + after);
  const prints = [];
  for (const view of [original, padded]) {
    const projected = project(view, regions, [], [], spaceInside);
    if (!projected?.inside[0] || flatten(projected.outside) !== outside) return null;
    prints.push(projected.inside[0]);
  }
  return prints;
}

// A math block can arrive before a sentence higher up the page and can
// lower a page's average confidence. Move one whole, high-confidence line
// only when its exact text and physical side of the display both match.
function separateLine(view, region, line, above) {
  const blocks = view.blocks;
  if (!valid(region) || !blocks?.length || blocks.map(b => b.text).join('\n') !== view.text) return null;
  const lines = blocks.filter(({ boundingBox: box }) => valid(box)
    && (1 - box.y <= region.y || 1 - box.y - box.h >= region.y + region.h));
  if (lines.length !== 1 || !(lines[0].confidence >= .97) || lines[0].text !== line) return null;
  const [outer] = lines;
  if ((1 - outer.boundingBox.y <= region.y) !== above) return null;
  const ordered = blocks.filter(block => block !== outer);
  if (above) ordered.unshift(outer);
  else ordered.push(outer);
  return { ...view, blocks: ordered, text: ordered.map(b => b.text).join('\n') };
}

function shortDisplay(doc, range, original, padded) {
  const before = doc.text.slice(0, range.start).trim(), after = doc.text.slice(range.end).trim();
  let views = [original, padded];
  const oneLine = Boolean(before) !== Boolean(after) && !/[\r\n]/u.test(before + after);
  const ordered = oneLine && views.map(v => separateLine(v, doc.formulaRegions[0], before || after, Boolean(before)));
  if (ordered && ordered.every(Boolean)) views = ordered;
  else if (!views.every(v => v.confidence >= .7)) return false;
  const prints = isolatedDisplay(doc, range, views[0], views[1], true);
  if (!prints) return false;
  // Avoid forming a word by joining two labels from different rows. A
  // printed label with nonbreaking space may touch one variable in OCR.
  const labels = [...range.tex.matchAll(/\\(?:text|mathrm)\s*\{([a-zA-Z ]+)(~?)\s*\}/gu)]
    .map(([, label, space]) => ({ name: label.replace(/ /gu, ''), space }));
  return prints.every(raw => coveredByFormula(raw.replace(/[a-zA-Z]+/gu, word => {
    if (/^(?:no|not|and|for|but)$/iu.test(word)) return word;
    return labels.some(({ name, space }) => name === word || (space && name.length >= 2
      && word.startsWith(name) && word.length === name.length + 1)) ? ' ' : word;
  }), range.tex));
}

module.exports = { atRight, shortDisplay, isolatedDisplay, layoutAgrees, proseForCounting };
