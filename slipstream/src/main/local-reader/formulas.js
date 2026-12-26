'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');

// Keep image positions separate from recognized text. Close-ups show the
// original pixels even when the two readings of a symbol disagree.
function formulaAreas({ size, formulas }) {
  const { width, height } = size || {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Array.isArray(formulas) || !formulas.length) return null;
  const boxes = [];
  for (const { x, y, w, h } of formulas) {
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < 1 || h < 1
      || x + w > width || y + h > height) continue;
    if (!boxes.some(b => x === b.x && y === b.y && w === b.w && h === b.h)) boxes.push({ x, y, w, h });
  }
  if (!boxes.length) return null;
  // Neighbouring inline equations rarely have identical top coordinates.
  const rows = [];
  for (const box of boxes.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1), first = row?.[0];
    if (first && box.y - first.y <= Math.min(first.h, box.h) / 2) row.push(box);
    else rows.push([box]);
  }
  return { width, height, boxes: rows.flatMap(row => row.sort((a, b) => a.x - b.x)) };
}

function tokens(text) {
  return [...text.matchAll(/\\[a-zA-Z]+|\\\S|\d+|[^\s]/gu)];
}

function sameTokens(left, right) {
  return left.length === right.length && left.every((token, i) => token[0] === right[i][0]);
}

// Only add a delimiter around the exact printed characters. Spacing between
// tokens may differ, but a digit, font command, or subscript never may.
function locate(text, wanted, items, existing, count) {
  if (wanted.length < 2 || wanted.length > 500) return null;
  const matches = [];
  for (let i = 0; i <= items.length - wanted.length; i++) {
    if (wanted[0][0] !== items[i][0] || !sameTokens(wanted, items.slice(i, i + wanted.length))) continue;
    const start = items[i].index;
    const last = items[i + wanted.length - 1];
    const end = last.index + last[0].length;
    if (existing.some(range => range.start < end && range.end > start)
      || /[\\\p{L}\d_^$]/u.test(text[start - 1] || '')
      || /[\p{L}\d_^$]/u.test(text[end] || '')
      || /[$\n]/u.test(text.slice(start, end))) continue;
    if (matches.length >= count || start < (matches.at(-1)?.end || 0)) return null;
    matches.push({ start, end });
  }
  return matches.length === count ? matches : null;
}

// A single scripted glyph can be transcribed with or without braces.
// Add delimiters only. Never infer a different letter, digit, font or index.
function simpleScript(wanted) {
  const compact = wanted.map(token => token[0]).join('');
  const raw = /^\\mathrm\{(.+)\}$/u.exec(compact)?.[1] ?? compact;
  const match = /^([A-Za-z][_^])(?:\{([A-Za-z0-9])\}|([A-Za-z0-9]))$/u.exec(raw);
  return match ? tokens(match[1] + (match[2] || match[3])) : null;
}

function reconcileFormulas(value, { formulas = [], clippedBottomY } = {}) {
  if (typeof value?.source !== 'string' || value.source.length > 45000
    || !Array.isArray(value.uncertain) || value.uncertain.length > 20) throw new Error('reading-image-invalid-output');
  const { source } = value;
  const uncertain = [...value.uncertain];
  const ranges = mathRanges(source);
  const available = ranges.map(range => tokens(range.tex));
  const items = tokens(source);
  const additions = [];
  let mismatch = false;
  const missing = new Map();
  for (const formula of formulas) {
    const wanted = tokens(formula.latex);
    const matched = available.findIndex(item => sameTokens(wanted, item));
    const risky = formula.confidence < .5 || formula.reviewEdge || formula.reviewAccent || formula.reviewSymbol;
    if (risky) mismatch = true;
    if (matched !== -1) {
      available.splice(matched, 1);
      continue;
    }
    const key = JSON.stringify(wanted.map(token => token[0]));
    const delimiter = formula.display ? '$$' : '$';
    const group = missing.get(key) || { wanted, delimiter, count: 0 };
    group.count++;
    if (risky || group.delimiter !== delimiter) group.blocked = true;
    missing.set(key, group);
  }
  // Count exact repeat occurrences after consuming existing delimited expressions.
  // Resolve larger expressions first so a repeated sub-expression cannot mark
  // the middle of a longer, independently recognized equation.
  for (const group of [...missing.values()].sort((a, b) => b.wanted.length - a.wanted.length)) {
    const find = target => locate(source, target, items, [...ranges, ...additions], group.count);
    let positions = !group.blocked && find(group.wanted);
    if (!positions) {
      mismatch = true;
      const withoutStyle = !group.blocked && group.delimiter === '$' && simpleScript(group.wanted);
      if (withoutStyle) positions = find(withoutStyle);
    }
    if (positions) for (const place of positions) additions.push({ ...place, delimiter: group.delimiter });
  }
  // Standalone TeX glyphs are otherwise displayed as literal backslashes.
  for (const hit of source.matchAll(/(?<![\\$\w])\\(?:var)?(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)(?![\w^{}$])/giu)) {
    const start = hit.index;
    if (![...ranges, ...additions].some(r => start >= r.start && start < r.end))
      additions.push({ start, end: start + hit[0].length, delimiter: '$' });
  }
  let text = source;
  for (const { start, end, delimiter } of additions.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + delimiter + text.slice(start, end) + delimiter + text.slice(end);
  }
  if (clippedBottomY != null) uncertain.push('底部可能有被截断的公式。请把下一行也框进来。');
  if (mismatch) uncertain.push('两次识别未能确认所有公式。请对照原图核对符号、上下标和字形。');
  return { source: text, uncertain: uncertain.slice(0, 20) };
}

module.exports = { reconcileFormulas, formulaAreas };
